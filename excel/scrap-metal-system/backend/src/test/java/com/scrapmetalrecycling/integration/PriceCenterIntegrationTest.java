package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.ProductCreateRequest;
import com.scrapmetalrecycling.dto.ProductDTO;
import com.scrapmetalrecycling.service.CatalogPublisher;
import com.scrapmetalrecycling.service.PriceCenterCatalog;
import com.scrapmetalrecycling.service.PriceCenterMappingService;
import com.scrapmetalrecycling.service.PriceCenterService;
import com.scrapmetalrecycling.service.PriceCenterSyncDispatcher;
import com.scrapmetalrecycling.service.PriceCenterSyncService;
import com.scrapmetalrecycling.service.PriceCenterStateRepository;
import com.scrapmetalrecycling.service.ProductFeedSender;
import com.scrapmetalrecycling.service.ProductService;
import com.scrapmetalrecycling.service.ProductPriceRelationService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.core.io.ClassPathResource;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;

@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=price-center-integration-test-only-secret",
        "app.price-center.product-public-control.enabled=true",
        "app.product-feed.scheduler.enabled=false",
        "app.public-price.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false"
})
@DisplayName("统合: 官网价格中心事务、审计和 18/18 全局门")
class PriceCenterIntegrationTest {
    private static final ObjectMapper MAPPER = new ObjectMapper();
    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("pricecenter")
            .withUsername("postgres")
            .withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired JdbcTemplate jdbc;
    @Autowired PriceCenterService service;
    @Autowired PriceCenterSyncService sync;
    @Autowired PriceCenterMappingService mappings;
    @Autowired PriceCenterStateRepository state;
    @Autowired ProductService products;
    @Autowired ProductPriceRelationService relations;
    @MockBean PriceCenterSyncDispatcher dispatcher;

    private final CurrentActor operator =
            new CurrentActor(7007L, "operator-7007", "真实员工", "OPERATOR", Set.of());
    private List<Long> productIds;
    private long mappingVersionId;

    @BeforeEach
    void setUp() {
        jdbc.update("INSERT INTO operators (id,name,login_code,role,active) VALUES (7007,?,?,?,TRUE) "
                        + "ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name,login_code=EXCLUDED.login_code,active=TRUE",
                "真实员工", "operator-7007", "OPERATOR");
        jdbc.update("DELETE FROM public_price_candidate_items");
        jdbc.update("DELETE FROM public_price_candidates");
        jdbc.update("DELETE FROM public_price_mappings");
        jdbc.update("DELETE FROM public_price_mapping_versions");
        jdbc.update("DELETE FROM website_price_center_item_status");
        jdbc.update("DELETE FROM website_price_center_product_status");
        jdbc.update("DELETE FROM website_price_center_audit");
        jdbc.update("DELETE FROM product_price_relation_audit");
        jdbc.update("DELETE FROM product_price_relations");
        jdbc.update("DELETE FROM price_history WHERE product_name LIKE 'PC-IT-%'");
        jdbc.update("DELETE FROM products WHERE name LIKE 'PC-IT-%'");
        jdbc.update("UPDATE products SET website_public_active=FALSE, website_sort_order=NULL");
        jdbc.update("UPDATE website_price_center_sync_state SET status='RETRYING', "
                + "requested_generation=0, last_error_code=NULL, last_error_summary=NULL WHERE id=1");

        String suffix = UUID.randomUUID().toString().substring(0, 8);
        productIds = new ArrayList<>();
        for (int i = 0; i < 18; i++) {
            Long id = jdbc.queryForObject("INSERT INTO products "
                            + "(name, unit_price, unit, category, is_active, website_public_active) "
                            + "VALUES (?, 40, 'kg', 'PC-IT', TRUE, FALSE) RETURNING id",
                    Long.class, "PC-IT-" + suffix + "-" + i);
            productIds.add(id);
        }
        mappingVersionId = jdbc.queryForObject("INSERT INTO public_price_mapping_versions "
                        + "(mapping_version, status, confirmed_at, actor_operator_id, actor_login_code, actor_name) "
                        + "VALUES (?, 'CONFIRMED', now(), ?, ?, ?) RETURNING id",
                Long.class, "pc-it-" + suffix, operator.operatorId(), operator.loginCode(), operator.name());
        for (int i = 0; i < 18; i++) {
            jdbc.update("INSERT INTO public_price_mappings "
                            + "(mapping_version_id, public_item_id, product_id, selection_rule) "
                            + "VALUES (?, ?::uuid, ?, 'SINGLE')",
                    mappingVersionId, PriceCenterCatalog.items().get(i).publicItemId(), productIds.get(i));
        }
    }

    @Test
    @DisplayName("固定控除kg: 実サービスの作成・更新・読戻しは合法値を保存し、省略は既存値を保つ")
    void defaultWeightDeductionCreateUpdateAndReadbackUseRealDatabase() {
        ProductCreateRequest request = new ProductCreateRequest();
        request.setName("PC-IT-deduction-" + UUID.randomUUID());
        request.setCategory("PC-IT");
        request.setUnitPrice(new BigDecimal("250"));
        request.setDustRate(new BigDecimal("5"));
        ProductDTO created = products.create(request);
        assertThat(created.getDefaultWeightDeduction()).isEqualByComparingTo("0");
        for (String legal : List.of("10.25", "99999", "0")) {
            ProductDTO patch = new ProductDTO();
            patch.setDefaultWeightDeduction(new BigDecimal(legal));
            ProductDTO saved = products.update(created.getId(), patch, operator.name());
            assertThat(saved.getDefaultWeightDeduction()).isEqualByComparingTo(legal);
            assertThat(products.getById(created.getId()).getDefaultWeightDeduction()).isEqualByComparingTo(legal);
        }
        request.setName("PC-IT-deduction-explicit-" + UUID.randomUUID());
        request.setDefaultWeightDeduction(new BigDecimal("10.125"));
        ProductDTO explicit = products.create(request);
        assertThat(products.getById(explicit.getId()).getDefaultWeightDeduction()).isEqualByComparingTo("10.13");
        ProductDTO priceOnly = new ProductDTO();
        priceOnly.setUnitPrice(new BigDecimal("260"));
        products.update(explicit.getId(), priceOnly, operator.name());
        assertThat(products.getById(explicit.getId()).getDefaultWeightDeduction())
                .as("控除を送らない既存クライアントは控除を消さない").isEqualByComparingTo("10.13");
    }

    @Test
    @DisplayName("売りの控除%: 更新・読戻しは 0〜100 を保存し、省略は既存値を保ち、範囲外は改価ごと巻戻す")
    void saleDeductionRateUpdateAndReadbackUseRealDatabase() {
        ProductCreateRequest request = new ProductCreateRequest();
        request.setName("PC-IT-sale-deduction-" + UUID.randomUUID());
        request.setCategory("PC-IT");
        request.setUnitPrice(new BigDecimal("250"));
        ProductDTO created = products.create(request);
        assertThat(created.getSaleDeductionRate()).isEqualByComparingTo("0");
        for (String legal : List.of("1", "2.5", "100", "0", "1")) {
            ProductDTO patch = new ProductDTO();
            patch.setSaleDeductionRate(new BigDecimal(legal));
            assertThat(products.update(created.getId(), patch, operator.name()).getSaleDeductionRate()).isEqualByComparingTo(legal);
            assertThat(products.getById(created.getId()).getSaleDeductionRate()).isEqualByComparingTo(legal);
        }
        ProductDTO priceOnly = new ProductDTO();
        priceOnly.setUnitPrice(new BigDecimal("260"));
        products.update(created.getId(), priceOnly, operator.name());
        assertThat(products.getById(created.getId()).getSaleDeductionRate())
                .as("率を送らない既存クライアントは率を消さない").isEqualByComparingTo("1");
        for (String illegal : List.of("-0.01", "100.01")) {
            ProductDTO patch = new ProductDTO();
            patch.setUnitPrice(new BigDecimal("999"));
            patch.setSaleDeductionRate(new BigDecimal(illegal));
            assertThatThrownBy(() -> products.update(created.getId(), patch, operator.name()))
                    .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("売りの控除 %");
            assertThat(products.getById(created.getId()).getUnitPrice()).isEqualByComparingTo("260");
        }
    }

    @Test
    @DisplayName("固定控除kg: 負値・上限超過は作成と更新で拒否し、同時の改価と履歴も巻戻す")
    void invalidDefaultWeightDeductionRejectsCreateAndRollsBackWholeUpdate() {
        long productId = productIds.getFirst();
        Map<String, Object> before = jdbc.queryForMap("SELECT * FROM products WHERE id=?", productId);
        Integer historyBefore = jdbc.queryForObject("SELECT count(*) FROM price_history WHERE product_id=?", Integer.class, productId);
        for (String illegal : List.of("-0.01", "100000")) {
            ProductCreateRequest request = new ProductCreateRequest();
            request.setName("PC-IT-invalid-deduction-" + UUID.randomUUID());
            request.setCategory("PC-IT");
            request.setUnitPrice(new BigDecimal("250"));
            request.setDefaultWeightDeduction(new BigDecimal(illegal));
            assertThatThrownBy(() -> products.create(request)).isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("固定控除 kg");
            assertThat(jdbc.queryForObject("SELECT count(*) FROM products WHERE name=?", Integer.class, request.getName())).isZero();

            ProductDTO patch = new ProductDTO();
            patch.setUnitPrice(new BigDecimal("999"));
            patch.setDefaultWeightDeduction(new BigDecimal(illegal));
            assertThatThrownBy(() -> products.update(productId, patch, operator.name()))
                    .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("固定控除 kg");
            assertThat(jdbc.queryForMap("SELECT * FROM products WHERE id=?", productId)).isEqualTo(before);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM price_history WHERE product_id=?", Integer.class, productId))
                    .as("拒否した改価の履歴も残さない").isEqualTo(historyBefore);
        }
    }

    @Test
    @DisplayName("普通员工保存: 价格版本/历史/真实审计同事务，flag 独立且 commit 后触发同步")
    void ordinaryOperatorSaveUsesControlledRulesAndRealAudit() {
        long productId = productIds.get(0);
        Long versionBefore = jdbc.queryForObject(
                "SELECT global_price_version FROM controlled_price_state WHERE id=1", Long.class);

        PriceCenterService.PatchResult result = service.save(productId,
                new PriceCenterService.PatchRequest(BigDecimal.valueOf(43), true), operator);

        Map<String, Object> product = jdbc.queryForMap("SELECT unit_price, is_active, "
                + "website_public_active, row_version FROM products WHERE id=?", productId);
        assertThat((BigDecimal) product.get("unit_price")).isEqualByComparingTo("43");
        assertThat(product.get("is_active")).isEqualTo(true);
        assertThat(product.get("website_public_active")).isEqualTo(true);
        assertThat(((Number) product.get("row_version")).longValue()).isEqualTo(1L);
        assertThat(jdbc.queryForObject(
                "SELECT global_price_version FROM controlled_price_state WHERE id=1", Long.class))
                .isEqualTo(versionBefore + 1);
        assertThat(jdbc.queryForMap("SELECT change_type, operator_name FROM price_history "
                + "WHERE product_id=? ORDER BY id DESC LIMIT 1", productId))
                .containsEntry("change_type", "MANUAL")
                .containsEntry("operator_name", "真实员工");
        assertThat(jdbc.queryForMap("SELECT actor_operator_id, actor_login_code, actor_name, "
                + "website_flag_applied, outcome_code FROM website_price_center_audit "
                + "WHERE product_id=? ORDER BY id DESC LIMIT 1", productId))
                .containsEntry("actor_operator_id", 7007L)
                .containsEntry("actor_login_code", "operator-7007")
                .containsEntry("actor_name", "真实员工")
                .containsEntry("website_flag_applied", true)
                .containsEntry("outcome_code", "SAVED");
        assertThat(result.syncStatus()).isEqualTo(PriceCenterService.SyncStatus.SYNCING);
        verify(dispatcher, timeout(1000)).dispatch(eq(operator), anyLong());
    }

    @Test
    @DisplayName("商品级批量保存: 冲突行不覆盖，非冲突行同次保存且只请求一次完整快照")
    void productBatchSavesNonConflictingRowsAndReportsVersionConflicts() {
        long savedId = productIds.get(0);
        long conflictedId = productIds.get(1);
        jdbc.update("UPDATE products SET row_version=row_version+1 WHERE id=?", conflictedId);

        PriceCenterService.ProductBatchPatchResult result = service.saveProducts(
                new PriceCenterService.ProductBatchPatchRequest(List.of(
                        new PriceCenterService.ProductPatchCommand(savedId, 0,
                                new PriceCenterService.ProductPatchRequest(BigDecimal.valueOf(43), true,
                                        "鉄くず", "鉄", 10)),
                        new PriceCenterService.ProductPatchCommand(conflictedId, 0,
                                new PriceCenterService.ProductPatchRequest(BigDecimal.valueOf(44), true,
                                        "H鋼", "鉄", 20)))),
                operator);

        assertThat(result.saved()).hasSize(1);
        assertThat(result.saved().getFirst().productId()).isEqualTo(savedId);
        assertThat(result.conflicts()).containsExactly(new PriceCenterService.ProductConflict(conflictedId, 0, 1));
        assertThat(result.syncStatus()).isEqualTo(PriceCenterService.SyncStatus.SYNCING);
        assertThat(jdbc.queryForObject("SELECT unit_price FROM products WHERE id=?", BigDecimal.class, savedId))
                .isEqualByComparingTo("43");
        assertThat(jdbc.queryForObject("SELECT website_public_active FROM products WHERE id=?", Boolean.class, savedId))
                .isTrue();
        assertThat(jdbc.queryForObject("SELECT unit_price FROM products WHERE id=?", BigDecimal.class, conflictedId))
                .isEqualByComparingTo("40");
        verify(dispatcher, timeout(1000).times(1)).dispatch(eq(operator), anyLong());
    }

    @Test
    @DisplayName("商品级批量保存: 生产现状的64商品可以一次确认并只触发一次完整快照")
    void productBatchAcceptsCurrentProductionRosterSize() {
        String suffix = UUID.randomUUID().toString().substring(0, 8);
        List<Long> currentRoster = new ArrayList<>(productIds);
        for (int i = currentRoster.size(); i < 64; i++) {
            Long id = jdbc.queryForObject("INSERT INTO products "
                            + "(name, unit_price, unit, category, is_active, website_public_active) "
                            + "VALUES (?, 40, 'kg', 'PC-IT', TRUE, FALSE) RETURNING id",
                    Long.class, "PC-IT-64-" + suffix + "-" + i);
            currentRoster.add(id);
        }

        List<PriceCenterService.ProductPatchCommand> commands = new ArrayList<>();
        for (int i = 0; i < currentRoster.size(); i++) {
            commands.add(new PriceCenterService.ProductPatchCommand(currentRoster.get(i), 0,
                    new PriceCenterService.ProductPatchRequest(BigDecimal.valueOf(40), false,
                            null, null, (i + 1) * 10)));
        }

        PriceCenterService.ProductBatchPatchResult result = service.saveProducts(
                new PriceCenterService.ProductBatchPatchRequest(commands), operator);

        assertThat(result.saved()).hasSize(64);
        assertThat(result.conflicts()).isEmpty();
        assertThat(result.syncStatus()).isEqualTo(PriceCenterService.SyncStatus.SYNCING);
        verify(dispatcher, timeout(1000).times(1)).dispatch(eq(operator), anyLong());
    }

    @Test
    @DisplayName("首次切换初始化: 预选生产官网18项并建立同一份确认映射")
    void cutoverMigrationPreselectsOnlyVerifiedLegacyProducts() throws Exception {
        jdbc.update("UPDATE products SET website_public_active=FALSE, website_sort_order=NULL");
        jdbc.update("DELETE FROM public_price_mappings");
        jdbc.update("DELETE FROM public_price_mapping_versions");

        String migration = new ClassPathResource(
                "db/migration/V56__preselect_verified_website_products.sql")
                .getContentAsString(StandardCharsets.UTF_8);
        jdbc.execute(migration);
        jdbc.execute(new ClassPathResource(
                "db/migration/V57__seed_verified_legacy_website_mapping.sql")
                .getContentAsString(StandardCharsets.UTF_8));

        List<Map<String, Object>> selected = jdbc.queryForList(
                "SELECT canonical_code,website_sort_order FROM products "
                        + "WHERE website_public_active=TRUE ORDER BY website_sort_order");
        assertThat(selected).containsExactly(
                Map.of("canonical_code", "prod-00001", "website_sort_order", 0),
                Map.of("canonical_code", "prod-00047", "website_sort_order", 1),
                Map.of("canonical_code", "prod-00020", "website_sort_order", 2),
                Map.of("canonical_code", "prod-00031", "website_sort_order", 3),
                Map.of("canonical_code", "prod-00034", "website_sort_order", 4),
                Map.of("canonical_code", "prod-00053", "website_sort_order", 8),
                Map.of("canonical_code", "prod-00026", "website_sort_order", 9),
                Map.of("canonical_code", "prod-00027", "website_sort_order", 10),
                Map.of("canonical_code", "prod-00041", "website_sort_order", 11),
                Map.of("canonical_code", "prod-00055", "website_sort_order", 12),
                Map.of("canonical_code", "prod-00032", "website_sort_order", 13),
                Map.of("canonical_code", "prod-00018", "website_sort_order", 14),
                Map.of("canonical_code", "prod-00045", "website_sort_order", 15),
                Map.of("canonical_code", "prod-00050", "website_sort_order", 16),
                Map.of("canonical_code", "prod-00037", "website_sort_order", 17),
                Map.of("canonical_code", "prod-00013", "website_sort_order", 18),
                Map.of("canonical_code", "prod-00010", "website_sort_order", 19),
                Map.of("canonical_code", "prod-00011", "website_sort_order", 20));

        PriceCenterMappingService.MappingSnapshot mapping = mappings.loadLatestConfirmed();
        assertThat(mapping.mappingVersion()).isEqualTo("legacy-website-prod-20260827");
        assertThat(mapping.ready()).isTrue();
        assertThat(mapping.items()).hasSize(18).allSatisfy(item -> {
            assertThat(item.reasonCode()).isEqualTo(PriceCenterMappingService.MappingReason.READY);
            assertThat(item.websitePublicActive()).isTrue();
        });
        assertThat(mapping.items()).extracting(PriceCenterMappingService.MappingItem::canonicalCode)
                .containsExactly(
                        "prod-00001", "prod-00020", "prod-00055", "prod-00031", "prod-00032",
                        "prod-00018", "prod-00047", "prod-00034", "prod-00026", "prod-00027",
                        "prod-00045", "prod-00050", "prod-00037", "prod-00041", "prod-00013",
                        "prod-00010", "prod-00053", "prod-00011");

        jdbc.update("UPDATE products SET website_public_active=FALSE, website_sort_order=NULL");
    }

    @Test
    @DisplayName("首次切换初始化: 已确认映射存在时绝不覆盖")
    void cutoverMigrationPreservesExistingConfirmedMapping() throws Exception {
        String existingVersion = jdbc.queryForObject(
                "SELECT mapping_version FROM public_price_mapping_versions WHERE id=?",
                String.class, mappingVersionId);

        String migration = new ClassPathResource(
                "db/migration/V56__preselect_verified_website_products.sql")
                .getContentAsString(StandardCharsets.UTF_8);
        jdbc.execute(migration);
        jdbc.execute(new ClassPathResource(
                "db/migration/V57__seed_verified_legacy_website_mapping.sql")
                .getContentAsString(StandardCharsets.UTF_8));

        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM public_price_mapping_versions", Integer.class)).isOne();
        assertThat(jdbc.queryForObject(
                "SELECT mapping_version FROM public_price_mapping_versions WHERE status='CONFIRMED'",
                String.class)).isEqualTo(existingVersion);
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM public_price_mappings WHERE mapping_version_id=?",
                Integer.class, mappingVersionId)).isEqualTo(18);
    }

    @Test
    @DisplayName("首次切换初始化: 18项任一项不满足条件时整段中止且不留下半份公开数据")
    void cutoverMigrationFailsClosedWhenVerifiedProductIsUnavailable() throws Exception {
        jdbc.update("UPDATE products SET website_public_active=FALSE, website_sort_order=NULL");
        jdbc.update("DELETE FROM public_price_mappings");
        jdbc.update("DELETE FROM public_price_mapping_versions");
        jdbc.update("UPDATE products SET is_active=FALSE WHERE canonical_code='prod-00011'");

        String migration = new ClassPathResource(
                "db/migration/V56__preselect_verified_website_products.sql")
                .getContentAsString(StandardCharsets.UTF_8);

        try {
            assertThatThrownBy(() -> jdbc.execute(migration))
                    .hasRootCauseInstanceOf(org.postgresql.util.PSQLException.class)
                    .hasStackTraceContaining(
                            "verified website preselection requires 18 active positive-price products, found 17");
            assertThat(jdbc.queryForObject(
                    "SELECT count(*) FROM products WHERE website_public_active=TRUE", Integer.class))
                    .isZero();
            assertThat(jdbc.queryForObject(
                    "SELECT count(*) FROM public_price_mapping_versions", Integer.class)).isZero();
            assertThat(jdbc.queryForObject(
                    "SELECT count(*) FROM public_price_mappings", Integer.class)).isZero();
        } finally {
            jdbc.update("UPDATE products SET is_active=TRUE WHERE canonical_code='prod-00011'");
            jdbc.update("UPDATE products SET website_public_active=FALSE, website_sort_order=NULL");
        }
    }

    @Test
    @DisplayName("首次切换映射: 18项任一项不满足条件时整段回滚")
    void legacyMappingMigrationFailsClosedWhenVerifiedProductIsUnavailable() throws Exception {
        jdbc.update("DELETE FROM public_price_mappings");
        jdbc.update("DELETE FROM public_price_mapping_versions");
        jdbc.update("UPDATE products SET is_active=FALSE WHERE canonical_code='prod-00011'");

        String migration = new ClassPathResource(
                "db/migration/V57__seed_verified_legacy_website_mapping.sql")
                .getContentAsString(StandardCharsets.UTF_8);

        try {
            assertThatThrownBy(() -> jdbc.execute(migration))
                    .hasRootCauseInstanceOf(org.postgresql.util.PSQLException.class)
                    .hasStackTraceContaining(
                            "verified website mapping requires 18 active positive-price products, found 17");
            assertThat(jdbc.queryForObject(
                    "SELECT count(*) FROM public_price_mapping_versions", Integer.class)).isZero();
            assertThat(jdbc.queryForObject(
                    "SELECT count(*) FROM public_price_mappings", Integer.class)).isZero();
        } finally {
            jdbc.update("UPDATE products SET is_active=TRUE WHERE canonical_code='prod-00011'");
        }
    }

    @Test
    @DisplayName("商品级批量保存: 公开商品的全站顺序重复时整批拒绝且不留下半份修改")
    void productBatchRejectsDuplicatePublicSortOrderAtomically() {
        long firstId = productIds.get(0);
        long secondId = productIds.get(1);

        assertThatThrownBy(() -> service.saveProducts(
                new PriceCenterService.ProductBatchPatchRequest(List.of(
                        new PriceCenterService.ProductPatchCommand(firstId, 0,
                                new PriceCenterService.ProductPatchRequest(BigDecimal.valueOf(43), true,
                                        "鉄くず", "鉄", 10)),
                        new PriceCenterService.ProductPatchCommand(secondId, 0,
                                new PriceCenterService.ProductPatchRequest(BigDecimal.valueOf(44), true,
                                        "H鋼", "鉄", 10)))),
                operator))
                .isInstanceOfSatisfying(PriceCenterService.PriceCenterException.class,
                        error -> assertThat(error.code())
                                .isEqualTo(PriceCenterService.ErrorCode.INVALID_WEBSITE_SORT_ORDER));

        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM products WHERE id IN (?,?) AND website_public_active=TRUE",
                Integer.class, firstId, secondId)).isZero();
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM website_price_center_audit WHERE product_id IN (?,?)",
                Integer.class, firstId, secondId)).isZero();
    }

    @Test
    @DisplayName("完整 CSV 导入: 最终确认才原子保存；版本过期时整份拒绝且不留下半份改价")
    void productImportSavesAtomicallyAndRejectsStaleRoster() {
        long targetId = productIds.get(0);
        String targetCode = jdbc.queryForObject("SELECT canonical_code FROM products WHERE id=?", String.class, targetId);
        List<PriceCenterService.ProductImportRow> imported = fullImportRows();
        List<PriceCenterService.ProductImportRow> changed = imported.stream().map(row ->
                row.canonicalCode().equals(targetCode)
                        ? new PriceCenterService.ProductImportRow(row.canonicalCode(), row.name(), row.unit(),
                        row.internalActive(), BigDecimal.valueOf(43), true, row.rowVersion())
                        : row).toList();

        PriceCenterService.ProductImportSaveResult saved = service.saveProductImport(
                new PriceCenterService.ProductImportRequest(changed), operator);

        assertThat(saved.preview().expectedItemCount()).isEqualTo(imported.size());
        assertThat(saved.preview().rows()).containsExactlyElementsOf(changed);
        assertThat(saved.save().saved()).extracting(PriceCenterService.ProductPatchResult::productId)
                .contains(targetId);
        assertThat(jdbc.queryForObject("SELECT unit_price FROM products WHERE id=?", BigDecimal.class, targetId))
                .isEqualByComparingTo("43");
        assertThat(jdbc.queryForObject("SELECT website_public_active FROM products WHERE id=?", Boolean.class, targetId))
                .isTrue();

        List<PriceCenterService.ProductImportRow> stale = fullImportRows().stream().map(row ->
                row.canonicalCode().equals(targetCode)
                        ? new PriceCenterService.ProductImportRow(row.canonicalCode(), row.name(), row.unit(),
                        row.internalActive(), BigDecimal.valueOf(44), false, row.rowVersion())
                        : row).toList();
        jdbc.update("UPDATE products SET row_version=row_version+1 WHERE id=?", targetId);

        org.assertj.core.api.Assertions.assertThatThrownBy(() -> service.saveProductImport(
                        new PriceCenterService.ProductImportRequest(stale), operator))
                .isInstanceOf(PriceCenterService.PriceCenterException.class)
                .extracting("code").isEqualTo(PriceCenterService.ErrorCode.PRODUCT_IMPORT_VERSION_CONFLICT);
        assertThat(jdbc.queryForObject("SELECT unit_price FROM products WHERE id=?", BigDecimal.class, targetId))
                .isEqualByComparingTo("43");
        assertThat(jdbc.queryForObject("SELECT website_public_active FROM products WHERE id=?", Boolean.class, targetId))
                .isTrue();
    }

    @Test
    @DisplayName("关联价格: 固定差额规则可以保存，但反向引用必须被拒绝为循环")
    void relatedPriceRulesRejectCycles() {
        relations.upsert(new ProductPriceRelationService.RelationRequest(
                productIds.get(0), productIds.get(1), BigDecimal.valueOf(20)), operator);

        org.assertj.core.api.Assertions.assertThatThrownBy(() -> relations.upsert(
                        new ProductPriceRelationService.RelationRequest(
                                productIds.get(1), productIds.get(0), BigDecimal.valueOf(-20)), operator))
                .isInstanceOf(PriceCenterService.PriceCenterException.class)
                .extracting("code").isEqualTo(PriceCenterService.ErrorCode.PRODUCT_RELATION_CYCLE);
        assertThat(relations.list(operator)).extracting(ProductPriceRelationService.RelationView::dependentProductId)
                .contains(productIds.get(0)).doesNotContain(productIds.get(1));
    }

    private BigDecimal priceOf(long productId) {
        return jdbc.queryForObject("SELECT unit_price FROM products WHERE id=?", BigDecimal.class, productId);
    }

    private int relationHistoryRows(long productId) {
        return jdbc.queryForObject("SELECT count(*) FROM price_history WHERE product_id=? AND change_type='RELATION'",
                Integer.class, productId);
    }

    @Test
    @DisplayName("关联价格(2026-09-29 自动跟随): 保存规则当场把从属商品改成 基准+差额，并留 RELATION 履历")
    void relationRuleAppliesImmediately() {
        long base = productIds.get(1);
        long dependent = productIds.get(0);

        relations.upsert(new ProductPriceRelationService.RelationRequest(
                dependent, base, BigDecimal.valueOf(-2)), operator);

        assertThat(priceOf(dependent)).isEqualByComparingTo("38");
        assertThat(relationHistoryRows(dependent)).isOne();
        assertThat(jdbc.queryForObject("SELECT change_reason FROM price_history WHERE product_id=? "
                + "AND change_type='RELATION'", String.class, dependent)).contains("-2");
    }

    @Test
    @DisplayName("关联价格: 商品管理改基准价 → 从属商品连锁跟随（A→B→C）")
    void baseUpdateCascadesThroughChain() {
        long base = productIds.get(1);
        long child = productIds.get(0);
        long grandChild = productIds.get(2);
        relations.upsert(new ProductPriceRelationService.RelationRequest(child, base, BigDecimal.valueOf(-2)), operator);
        relations.upsert(new ProductPriceRelationService.RelationRequest(grandChild, child, BigDecimal.valueOf(-1)), operator);
        assertThat(priceOf(grandChild)).isEqualByComparingTo("37");

        products.update(base, com.scrapmetalrecycling.dto.ProductDTO.builder()
                .unitPrice(BigDecimal.valueOf(50)).build(), operator.name());

        assertThat(priceOf(base)).isEqualByComparingTo("50");
        assertThat(priceOf(child)).isEqualByComparingTo("48");
        assertThat(priceOf(grandChild)).isEqualByComparingTo("47");
    }

    @Test
    @DisplayName("关联价格: 一括调价(%)里基准和从属都在时，从属不按%算而是跟随基准，且只写一行履历")
    void batchPercentKeepsDependentOnRule() {
        long base = productIds.get(1);
        long dependent = productIds.get(0);
        relations.upsert(new ProductPriceRelationService.RelationRequest(dependent, base, BigDecimal.valueOf(-2)), operator);
        int historyBefore = jdbc.queryForObject("SELECT count(*) FROM price_history WHERE product_id=?",
                Integer.class, dependent);

        products.batchUpdatePrices(new com.scrapmetalrecycling.dto.BatchPriceUpdateRequest(
                null, List.of(base, dependent), "PERCENT", BigDecimal.valueOf(10), null, "試験"), operator.name());

        assertThat(priceOf(base)).isEqualByComparingTo("44");
        assertThat(priceOf(dependent)).isEqualByComparingTo("42");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM price_history WHERE product_id=?",
                Integer.class, dependent)).isEqualTo(historyBefore + 1);
    }

    @Test
    @DisplayName("关联价格: 从属会变成 0 円以下的改价整笔拒绝，基准价也不动")
    void followingIntoNonPositivePriceIsRejected() {
        long base = productIds.get(1);
        long dependent = productIds.get(0);
        relations.upsert(new ProductPriceRelationService.RelationRequest(dependent, base, BigDecimal.valueOf(-30)), operator);
        assertThat(priceOf(dependent)).isEqualByComparingTo("10");

        assertThatThrownBy(() -> products.update(base, com.scrapmetalrecycling.dto.ProductDTO.builder()
                .unitPrice(BigDecimal.valueOf(25)).build(), operator.name()))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("関連価格");
        assertThat(priceOf(base)).isEqualByComparingTo("40");
        assertThat(priceOf(dependent)).isEqualByComparingTo("10");
    }

    @Test
    @DisplayName("关联价格: 价格中心一括保存同时含基准和从属时，从属不会因跟随被判成版本冲突")
    void priceCenterBatchWithBaseAndDependentHasNoFalseConflict() {
        long base = productIds.get(0);
        long dependent = productIds.get(1);
        relations.upsert(new ProductPriceRelationService.RelationRequest(dependent, base, BigDecimal.valueOf(-2)), operator);
        long baseVersion = jdbc.queryForObject("SELECT row_version FROM products WHERE id=?", Long.class, base);
        long dependentVersion = jdbc.queryForObject("SELECT row_version FROM products WHERE id=?", Long.class, dependent);

        PriceCenterService.ProductBatchPatchResult result = service.saveProducts(
                new PriceCenterService.ProductBatchPatchRequest(List.of(
                        new PriceCenterService.ProductPatchCommand(base, baseVersion,
                                new PriceCenterService.ProductPatchRequest(BigDecimal.valueOf(50), false,
                                        "鉄くず", "鉄", 10)),
                        new PriceCenterService.ProductPatchCommand(dependent, dependentVersion,
                                new PriceCenterService.ProductPatchRequest(BigDecimal.valueOf(48), false,
                                        "タンク", "鉄", 20)))),
                operator);

        assertThat(result.conflicts()).isEmpty();
        assertThat(priceOf(base)).isEqualByComparingTo("50");
        assertThat(priceOf(dependent)).isEqualByComparingTo("48");
    }

    @Test
    @DisplayName("関連価格: 一括の先頭が従属でも三段目まで最終の基準価格に追従する")
    void priceCenterBatchOrdersRelatedChainByDependencyNotProductId() {
        long base = productIds.get(1);
        long child = productIds.get(0);
        long grandChild = productIds.get(2);
        relations.upsert(new ProductPriceRelationService.RelationRequest(child, base, BigDecimal.valueOf(-2)), operator);
        relations.upsert(new ProductPriceRelationService.RelationRequest(grandChild, child, BigDecimal.valueOf(-1)), operator);
        long baseVersion = jdbc.queryForObject("SELECT row_version FROM products WHERE id=?", Long.class, base);
        long childVersion = jdbc.queryForObject("SELECT row_version FROM products WHERE id=?", Long.class, child);

        PriceCenterService.ProductBatchPatchResult result = service.saveProducts(
                new PriceCenterService.ProductBatchPatchRequest(List.of(
                        new PriceCenterService.ProductPatchCommand(child, childVersion,
                                new PriceCenterService.ProductPatchRequest(BigDecimal.valueOf(39), false,
                                        "鉄くず", "鉄", 10)),
                        new PriceCenterService.ProductPatchCommand(base, baseVersion,
                                new PriceCenterService.ProductPatchRequest(BigDecimal.valueOf(50), false,
                                        "タンク", "鉄", 20)))), operator);

        assertThat(result.conflicts()).isEmpty();
        assertThat(priceOf(base)).isEqualByComparingTo("50");
        assertThat(priceOf(child)).isEqualByComparingTo("48");
        assertThat(priceOf(grandChild)).isEqualByComparingTo("47");
    }

    @Test
    @DisplayName("全局价格中心历史合并显示关联规则审计，并可按来源筛选")
    void globalHistoryIncludesRelationAudits() {
        relations.upsert(new ProductPriceRelationService.RelationRequest(
                productIds.get(0), productIds.get(1), BigDecimal.valueOf(20)), operator);

        assertThat(service.globalHistory("PRICE_RELATION", "真实员工", 20, operator))
                .extracting(PriceCenterService.GlobalHistoryEntry::source)
                .containsExactly("PRICE_RELATION");
    }

    @Test
    @DisplayName("DECIMAL(10,2) 最大整数成功；上界+1稳定 400 且不触发 PostgreSQL overflow")
    void priceColumnBoundaryIsValidatedBeforePostgres() {
        long productId = productIds.get(0);

        service.save(productId,
                new PriceCenterService.PatchRequest(new BigDecimal("99999999"), false), operator);
        assertThat(jdbc.queryForObject("SELECT unit_price FROM products WHERE id=?",
                BigDecimal.class, productId)).isEqualByComparingTo("99999999");

        org.assertj.core.api.Assertions.assertThatThrownBy(() -> service.save(productId,
                        new PriceCenterService.PatchRequest(new BigDecimal("100000000"), false), operator))
                .isInstanceOf(PriceCenterService.PriceCenterException.class)
                .satisfies(error -> {
                    PriceCenterService.PriceCenterException actual =
                            (PriceCenterService.PriceCenterException) error;
                    assertThat(actual.status().value()).isEqualTo(400);
                    assertThat(actual.code()).isEqualTo(PriceCenterService.ErrorCode.INVALID_PRICE);
                });
        assertThat(jdbc.queryForObject("SELECT unit_price FROM products WHERE id=?",
                BigDecimal.class, productId)).isEqualByComparingTo("99999999");
    }

    @Test
    @DisplayName("任一映射缺失: 目标内部价仍保存，website flag 与 is_active 均不改变")
    void incompleteMappingSavesPriceButBlocksWebsiteFlagGlobally() {
        long productId = productIds.get(0);
        jdbc.update("DELETE FROM public_price_mappings WHERE mapping_version_id=? AND product_id=?",
                mappingVersionId, productIds.get(17));
        assertThat(mappings.loadLatestConfirmed().ready()).isFalse();

        PriceCenterService.PatchResult result = service.save(productId,
                new PriceCenterService.PatchRequest(BigDecimal.valueOf(44), true), operator);

        Map<String, Object> product = jdbc.queryForMap(
                "SELECT unit_price, is_active, website_public_active FROM products WHERE id=?", productId);
        assertThat((BigDecimal) product.get("unit_price")).isEqualByComparingTo("44");
        assertThat(product.get("is_active")).isEqualTo(true);
        assertThat(product.get("website_public_active")).isEqualTo(false);
        assertThat(result.internalPriceSaved()).isTrue();
        assertThat(result.websiteFlagApplied()).isFalse();
        assertThat(result.blockedReason()).isEqualTo("MAPPING_MISSING");
        assertThat(jdbc.queryForMap("SELECT website_flag_applied, outcome_code, actor_operator_id "
                + "FROM website_price_center_audit WHERE product_id=? ORDER BY id DESC LIMIT 1", productId))
                .containsEntry("website_flag_applied", false)
                .containsEntry("outcome_code", "MAPPING_MISSING")
                .containsEntry("actor_operator_id", 7007L);
    }

    @Test
    @DisplayName("价格事务先提交；随后远端不可用只转 RETRYING，不回滚内部价格或改变 is_active")
    void remoteFailureAfterCommitDoesNotRollbackSavedPrice() {
        long productId = productIds.get(0);
        service.save(productId,
                new PriceCenterService.PatchRequest(BigDecimal.valueOf(46), true), operator);

        PriceCenterSyncService.SyncResult failed =
                sync.synchronize(operator, state.current().requestedGeneration());

        assertThat(failed.status()).isEqualTo(PriceCenterService.SyncStatus.RETRYING);
        assertThat(failed.errorCode()).isEqualTo(PriceCenterService.ErrorCode.PUBLISHER_DISABLED);
        assertThat(jdbc.queryForMap("SELECT unit_price, is_active, website_public_active "
                + "FROM products WHERE id=?", productId))
                .containsEntry("is_active", true)
                .containsEntry("website_public_active", true)
                .satisfies(row -> assertThat((BigDecimal) row.get("unit_price"))
                        .isEqualByComparingTo("46"));
        assertThat(jdbc.queryForMap("SELECT status, last_error_code, last_error_summary "
                + "FROM website_price_center_sync_state WHERE id=1"))
                .containsEntry("status", "RETRYING")
                .containsEntry("last_error_code", "PUBLISHER_DISABLED")
                .containsEntry("last_error_summary", "官网同步尚未启用，系统会自动重试");
    }

    @Test
    @DisplayName("映射只读取时间上最新的 CONFIRMED 版本，不采用更晚创建的 DRAFT")
    void mappingLoadsLatestConfirmedVersionOnly() {
        String latestName = "pc-it-latest-" + UUID.randomUUID().toString().substring(0, 8);
        long latestId = jdbc.queryForObject("INSERT INTO public_price_mapping_versions "
                        + "(mapping_version, status, confirmed_at, actor_operator_id, actor_login_code, actor_name) "
                        + "VALUES (?, 'CONFIRMED', now() + interval '1 minute', ?, ?, ?) RETURNING id",
                Long.class, latestName, operator.operatorId(), operator.loginCode(), operator.name());
        for (int i = 0; i < 18; i++) {
            jdbc.update("INSERT INTO public_price_mappings "
                            + "(mapping_version_id, public_item_id, product_id, selection_rule) "
                            + "VALUES (?, ?::uuid, ?, 'SINGLE')",
                    latestId, PriceCenterCatalog.items().get(i).publicItemId(), productIds.get(i));
        }
        jdbc.update("INSERT INTO public_price_mapping_versions "
                        + "(mapping_version, status, actor_operator_id, actor_login_code, actor_name) "
                        + "VALUES (?, 'DRAFT', ?, ?, ?)",
                "pc-it-draft-" + UUID.randomUUID().toString().substring(0, 8),
                operator.operatorId(), operator.loginCode(), operator.name());

        PriceCenterMappingService.MappingSnapshot snapshot = mappings.loadLatestConfirmed();

        assertThat(snapshot.mappingVersion()).isEqualTo(latestName);
        assertThat(snapshot.ready()).isTrue();
    }

    @Test
    @DisplayName("真实状态库: A 阻塞、B 提交后，A 完成绝不覆盖 B 的 SYNCING")
    void olderRunCannotOverwriteNewGenerationWhileCoalescedRerunWaits() throws Exception {
        CatalogPublisher publisher = org.mockito.Mockito.mock(CatalogPublisher.class);
        PriceCenterSyncService localSync = new PriceCenterSyncService(jdbc, mappings, publisher, state, true);
        ExecutorService pool = Executors.newSingleThreadExecutor();
        CountDownLatch drainFinished = new CountDownLatch(1);
        CountDownLatch aPosted = new CountDownLatch(1);
        CountDownLatch releaseA = new CountDownLatch(1);
        CountDownLatch bPosted = new CountDownLatch(1);
        CountDownLatch releaseB = new CountDownLatch(1);
        PriceCenterSyncDispatcher localDispatcher = new PriceCenterSyncDispatcher(
                localSync, state, task -> pool.submit(() -> {
                    try {
                        task.run();
                    } finally {
                        drainFinished.countDown();
                    }
                }));
        PriceCenterMappingService.MappingSnapshot snapshotA = mappings.loadLatestConfirmed();
        byte[] statusA = statusBody(snapshotA);
        AtomicInteger postCalls = new AtomicInteger();
        AtomicInteger getCalls = new AtomicInteger();
        when(publisher.post(anyString(), any(byte[].class), anyString(), anyLong()))
                .thenAnswer(invocation -> {
                    if (postCalls.incrementAndGet() == 1) {
                        aPosted.countDown();
                        releaseA.await(10, TimeUnit.SECONDS);
                    } else {
                        bPosted.countDown();
                        releaseB.await(10, TimeUnit.SECONDS);
                    }
                    return new CatalogPublisher.PublisherResponse(200, new byte[0]);
                });
        long generationA = state.requestSync(operator);

        try {
            localDispatcher.dispatch(operator, generationA);
            assertThat(aPosted.await(10, TimeUnit.SECONDS)).isTrue();

            service.save(productIds.get(0),
                    new PriceCenterService.PatchRequest(BigDecimal.valueOf(41), true), operator);
            long generationB = state.current().requestedGeneration();
            assertThat(generationB).isGreaterThan(generationA);
            byte[] statusB = statusBody(mappings.loadLatestConfirmed());
            when(publisher.get(anyString(), anyString(), anyLong())).thenAnswer(invocation ->
                    new CatalogPublisher.PublisherResponse(200,
                            getCalls.incrementAndGet() == 1 ? statusA : statusB));
            localDispatcher.dispatch(operator, generationB);

            releaseA.countDown();
            assertThat(bPosted.await(10, TimeUnit.SECONDS)).isTrue();
            PriceCenterStateRepository.State whileBWaits = state.current();
            assertThat(whileBWaits.requestedGeneration()).isEqualTo(generationB);
            assertThat(whileBWaits.status()).isEqualTo(PriceCenterService.SyncStatus.SYNCING);

            releaseB.countDown();
            assertThat(drainFinished.await(10, TimeUnit.SECONDS)).isTrue();
            assertThat(state.current().status()).isEqualTo(PriceCenterService.SyncStatus.CONFIRMED);
            assertThat(state.current().requestedGeneration()).isEqualTo(generationB);
        } finally {
            releaseA.countDown();
            releaseB.countDown();
            pool.shutdownNow();
            pool.awaitTermination(10, TimeUnit.SECONDS);
        }
    }

    @Test
    @DisplayName("同步期间 latest CONFIRMED mapping version 改变时旧 generation 被 DB 失效门淘汰")
    void mappingVersionChangeDuringSyncSupersedesOldGeneration() throws Exception {
        CatalogPublisher publisher = org.mockito.Mockito.mock(CatalogPublisher.class);
        PriceCenterSyncService localSync = new PriceCenterSyncService(jdbc, mappings, publisher, state, true);
        PriceCenterMappingService.MappingSnapshot before = mappings.loadLatestConfirmed();
        byte[] status = statusBody(before);
        when(publisher.post(anyString(), any(byte[].class), anyString(), anyLong()))
                .thenReturn(new CatalogPublisher.PublisherResponse(200, new byte[0]));
        when(publisher.get(anyString(), anyString(), anyLong())).thenAnswer(invocation -> {
            insertNewConfirmedMappingVersion();
            return new CatalogPublisher.PublisherResponse(200, status);
        });
        long generation = state.requestSync(operator);

        PriceCenterSyncService.SyncResult result = localSync.synchronize(operator, generation);

        assertThat(result.status()).isEqualTo(PriceCenterService.SyncStatus.SYNCING);
        assertThat(result.errorCode()).isNull();
        assertThat(state.current().requestedGeneration()).isGreaterThan(generation);
        assertThat(state.current().status()).isEqualTo(PriceCenterService.SyncStatus.SYNCING);
        assertThat(state.current().lastErrorCode()).isNull();
    }

    @Test
    @DisplayName("同步期间受控全局价格版本改变时不得确认旧快照")
    void globalPriceVersionChangeDuringSyncStaysRetrying() throws Exception {
        CatalogPublisher publisher = org.mockito.Mockito.mock(CatalogPublisher.class);
        PriceCenterSyncService localSync = new PriceCenterSyncService(jdbc, mappings, publisher, state, true);
        byte[] status = statusBody(mappings.loadLatestConfirmed());
        when(publisher.post(anyString(), any(byte[].class), anyString(), anyLong()))
                .thenReturn(new CatalogPublisher.PublisherResponse(200, new byte[0]));
        when(publisher.get(anyString(), anyString(), anyLong())).thenAnswer(invocation -> {
            jdbc.update("UPDATE controlled_price_state SET global_price_version=global_price_version+1 "
                    + "WHERE id=1");
            return new CatalogPublisher.PublisherResponse(200, status);
        });
        long generation = state.requestSync(operator);

        PriceCenterSyncService.SyncResult result = localSync.synchronize(operator, generation);

        assertThat(result.status()).isEqualTo(PriceCenterService.SyncStatus.RETRYING);
        assertThat(result.errorCode()).isEqualTo(PriceCenterService.ErrorCode.SNAPSHOT_CHANGED);
        assertThat(state.current().status()).isEqualTo(PriceCenterService.SyncStatus.RETRYING);
        assertThat(state.current().lastErrorCode()).isEqualTo("SNAPSHOT_CHANGED");
    }

    @Test
    @DisplayName("DB 失效门覆盖 product 快照四列，且每次变更原子留下新 generation 的 SYNCING")
    void productSnapshotColumnsInvalidateGenerationInDatabase() {
        assertDatabaseMutationInvalidates(() -> jdbc.update(
                "UPDATE products SET unit_price=unit_price+1 WHERE id=?", productIds.get(0)));
        assertDatabaseMutationInvalidates(() -> jdbc.update(
                "UPDATE products SET unit='本' WHERE id=?", productIds.get(0)));
        assertDatabaseMutationInvalidates(() -> jdbc.update(
                "UPDATE products SET is_active=FALSE WHERE id=?", productIds.get(0)));
        assertDatabaseMutationInvalidates(() -> jdbc.update(
                "UPDATE products SET website_public_active=TRUE WHERE id=?", productIds.get(0)));
    }

    @Test
    @DisplayName("V67: DB 失效门覆盖展示方式与区间三列（改展示方式必然触发新一轮同步）")
    void displayModeColumnsInvalidateGenerationInDatabase() {
        // range の CHECK は三列一体なので、有効な組み合わせで段階的に検証する
        assertDatabaseMutationInvalidates(() -> jdbc.update(
                "UPDATE products SET website_display_mode='range', website_price_low=100, "
                        + "website_price_high=200 WHERE id=?", productIds.get(0)));
        assertDatabaseMutationInvalidates(() -> jdbc.update(
                "UPDATE products SET website_price_high=300 WHERE id=?", productIds.get(0)));
        assertDatabaseMutationInvalidates(() -> jdbc.update(
                "UPDATE products SET website_display_mode='quote', website_price_low=NULL, "
                        + "website_price_high=NULL WHERE id=?", productIds.get(0)));
    }

    @Test
    @DisplayName("【V67 病灶根治验收】1 商品回执错价 → 全局 CONFIRMED+件数，该商品 MISMATCH，其余 MATCHED")
    void singleProductMismatchDoesNotDragEveryoneIntoRetrying() throws Exception {
        service.saveProducts(publishFirstTwo(), operator);

        CatalogPublisher publisher = org.mockito.Mockito.mock(CatalogPublisher.class);
        PriceCenterSyncService localSync = new PriceCenterSyncService(jdbc, mappings, publisher, state, true);
        when(publisher.post(anyString(), any(byte[].class), anyString(), anyLong()))
                .thenReturn(new CatalogPublisher.PublisherResponse(200, new byte[0]));
        com.fasterxml.jackson.databind.JsonNode root =
                MAPPER.readTree(statusBody(mappings.loadLatestConfirmed()));
        String firstCode = jdbc.queryForObject(
                "SELECT canonical_code FROM products WHERE id=?", String.class, productIds.get(0));
        for (com.fasterxml.jackson.databind.JsonNode node : root.path("productItems")) {
            if (firstCode.equals(node.path("sourceProductId").asText())) {
                ((com.fasterxml.jackson.databind.node.ObjectNode) node)
                        .put("priceLow", 9999).put("priceHigh", 9999);
            }
        }
        when(publisher.get(anyString(), anyString(), anyLong()))
                .thenReturn(new CatalogPublisher.PublisherResponse(200, MAPPER.writeValueAsBytes(root)));

        long generation = state.current().requestedGeneration();
        PriceCenterSyncService.SyncResult result = localSync.synchronize(operator, generation);

        assertThat(result.status()).isEqualTo(PriceCenterService.SyncStatus.CONFIRMED);
        assertThat(result.errorCode()).isEqualTo(PriceCenterService.ErrorCode.PRODUCT_PROJECTION_MISMATCH);
        PriceCenterStateRepository.State after = state.current();
        assertThat(after.status()).isEqualTo(PriceCenterService.SyncStatus.CONFIRMED);
        assertThat(after.lastErrorCode()).isEqualTo("PRODUCT_PROJECTION_MISMATCH");
        assertThat(after.lastErrorSummary()).contains("1 件");
        assertThat(jdbc.queryForObject("SELECT projection_state||'/'||mismatch_code "
                        + "FROM website_price_center_product_status WHERE product_id=?",
                String.class, productIds.get(0))).isEqualTo("MISMATCH/PRICE_MISMATCH");
        assertThat(jdbc.queryForObject("SELECT projection_state "
                        + "FROM website_price_center_product_status WHERE product_id=?",
                String.class, productIds.get(1))).isEqualTo("MATCHED");
    }

    @Test
    @DisplayName("V67: range 商品端到端 — wire 载两值、忠实回执后干净 CONFIRMED、回执缓存记 range")
    void rangeProductRoundTripsCleanly() throws Exception {
        PriceCenterService.ProductBatchPatchRequest publish = publishFirstTwo();
        java.util.List<PriceCenterService.ProductPatchCommand> commands =
                new java.util.ArrayList<>(publish.items());
        PriceCenterService.ProductPatchCommand first = commands.get(0);
        commands.set(0, new PriceCenterService.ProductPatchCommand(first.productId(),
                first.expectedRowVersion(), new PriceCenterService.ProductPatchRequest(
                        first.patch().price(), true, null, null, first.patch().websiteSortOrder(),
                        "range", 400L, 900L)));
        service.saveProducts(new PriceCenterService.ProductBatchPatchRequest(commands), operator);

        CatalogPublisher publisher = org.mockito.Mockito.mock(CatalogPublisher.class);
        PriceCenterSyncService localSync = new PriceCenterSyncService(jdbc, mappings, publisher, state, true);
        org.mockito.ArgumentCaptor<byte[]> body = org.mockito.ArgumentCaptor.forClass(byte[].class);
        when(publisher.post(anyString(), any(byte[].class), anyString(), anyLong()))
                .thenReturn(new CatalogPublisher.PublisherResponse(200, new byte[0]));
        when(publisher.get(anyString(), anyString(), anyLong())).thenAnswer(invocation ->
                new CatalogPublisher.PublisherResponse(200, statusBody(mappings.loadLatestConfirmed())));

        long generation = state.current().requestedGeneration();
        PriceCenterSyncService.SyncResult result = localSync.synchronize(operator, generation);

        assertThat(result.status()).isEqualTo(PriceCenterService.SyncStatus.CONFIRMED);
        assertThat(result.errorCode()).isNull();
        org.mockito.Mockito.verify(publisher).post(anyString(), body.capture(), anyString(), anyLong());
        assertThat(new String(body.getValue(), java.nio.charset.StandardCharsets.UTF_8))
                .contains("\"displayMode\":\"range\",\"priceLow\":400,\"priceHigh\":900");
        assertThat(jdbc.queryForObject("SELECT display_mode||'/'||projection_state "
                        + "FROM website_price_center_product_status WHERE product_id=?",
                String.class, productIds.get(0))).isEqualTo("range/MATCHED");
    }

    /** 先頭 2 商品を公開する批量保存（行版本は DB から引き直す）。 */
    private PriceCenterService.ProductBatchPatchRequest publishFirstTwo() {
        java.util.List<PriceCenterService.ProductPatchCommand> commands = new java.util.ArrayList<>();
        for (int i = 0; i < 2; i++) {
            long rowVersion = jdbc.queryForObject(
                    "SELECT row_version FROM products WHERE id=?", Long.class, productIds.get(i));
            commands.add(new PriceCenterService.ProductPatchCommand(productIds.get(i), rowVersion,
                    new PriceCenterService.ProductPatchRequest(
                            BigDecimal.valueOf(40), true, null, null, 900 + i)));
        }
        return new PriceCenterService.ProductBatchPatchRequest(commands);
    }

    @Test
    @DisplayName("DB 失效门覆盖当前 CONFIRMED mapping rows 的 INSERT/UPDATE/DELETE")
    void currentMappingRowDmlInvalidatesGenerationInDatabase() {
        Long extraA = insertExtraProduct("mapping-a");
        Long extraB = insertExtraProduct("mapping-b");
        long[] rowId = new long[1];
        assertDatabaseMutationInvalidates(() -> rowId[0] = jdbc.queryForObject(
                "INSERT INTO public_price_mappings "
                        + "(mapping_version_id, public_item_id, product_id, selection_rule) "
                        + "VALUES (?, ?::uuid, ?, 'SINGLE') RETURNING id",
                Long.class, mappingVersionId, PriceCenterCatalog.items().get(0).publicItemId(), extraA));
        assertDatabaseMutationInvalidates(() -> jdbc.update(
                "UPDATE public_price_mappings SET product_id=? WHERE id=?", extraB, rowId[0]));
        assertDatabaseMutationInvalidates(() -> jdbc.update(
                "DELETE FROM public_price_mappings WHERE id=?", rowId[0]));
    }

    @Test
    @DisplayName("DB 失效门覆盖 mapping version 生效与删除，未生效 DRAFT 不制造假失效")
    void mappingVersionLifecycleInvalidatesOnlyWhenItCanChangeLatestConfirmed() {
        String version = "pc-it-trigger-" + UUID.randomUUID().toString().substring(0, 8);
        long beforeDraft = state.current().requestedGeneration();
        Long versionId = jdbc.queryForObject("INSERT INTO public_price_mapping_versions "
                        + "(mapping_version, status, actor_operator_id, actor_login_code, actor_name) "
                        + "VALUES (?, 'DRAFT', ?, ?, ?) RETURNING id",
                Long.class, version, operator.operatorId(), operator.loginCode(), operator.name());
        assertThat(state.current().requestedGeneration()).isEqualTo(beforeDraft);

        assertDatabaseMutationInvalidates(() -> jdbc.update(
                "UPDATE public_price_mapping_versions SET status='CONFIRMED', "
                        + "confirmed_at=now()+interval '5 minutes' WHERE id=?", versionId));
        assertDatabaseMutationInvalidates(() -> jdbc.update(
                "DELETE FROM public_price_mapping_versions WHERE id=?", versionId));
    }

    @Test
    @DisplayName("第二次 mapping 重读后 unit 提交，旧同步 generation 不得留下 CONFIRMED")
    void unitChangeAfterMappingRereadSupersedesOldRun() throws Exception {
        assertLateSnapshotMutationSupersedesOldRun(() -> jdbc.update(
                "UPDATE products SET unit='本' WHERE id=?", productIds.get(0)));
    }

    @Test
    @DisplayName("第二次 mapping 重读后 is_active 提交，旧同步 generation 不得留下 CONFIRMED")
    void activeChangeAfterMappingRereadSupersedesOldRun() throws Exception {
        assertLateSnapshotMutationSupersedesOldRun(() -> jdbc.update(
                "UPDATE products SET is_active=FALSE WHERE id=?", productIds.get(0)));
    }

    @Test
    @DisplayName("第二次 mapping 重读后 website control 提交，旧同步 generation 不得留下 CONFIRMED")
    void websiteControlChangeAfterMappingRereadSupersedesOldRun() throws Exception {
        assertLateSnapshotMutationSupersedesOldRun(() -> jdbc.update(
                "UPDATE products SET website_public_active=TRUE WHERE id=?", productIds.get(0)));
    }

    @Test
    @DisplayName("第二次 mapping 重读后 mapping row 提交，旧同步 generation 不得留下 CONFIRMED")
    void mappingRowChangeAfterMappingRereadSupersedesOldRun() throws Exception {
        assertLateSnapshotMutationSupersedesOldRun(() -> jdbc.update(
                "UPDATE public_price_mappings SET product_id=? "
                        + "WHERE mapping_version_id=? AND public_item_id=?::uuid",
                productIds.get(1), mappingVersionId, PriceCenterCatalog.items().get(0).publicItemId()));
    }

    @Test
    @DisplayName("旧确认先提交后 control 变更仍留下 SYNCING，下一次五分钟完整快照可自愈")
    void mutationAfterConfirmationLeavesSyncingAndScheduledTickSelfHeals() throws Exception {
        CatalogPublisher publisher = org.mockito.Mockito.mock(CatalogPublisher.class);
        PriceCenterSyncService localSync = new PriceCenterSyncService(jdbc, mappings, publisher, state, true);
        when(publisher.post(anyString(), any(byte[].class), anyString(), anyLong()))
                .thenReturn(new CatalogPublisher.PublisherResponse(200, new byte[0]));
        when(publisher.get(anyString(), anyString(), anyLong())).thenAnswer(invocation ->
                new CatalogPublisher.PublisherResponse(200,
                        statusBody(mappings.loadLatestConfirmed())));
        long confirmedGeneration = state.requestSync(operator);
        assertThat(localSync.synchronize(operator, confirmedGeneration).status())
                .isEqualTo(PriceCenterService.SyncStatus.CONFIRMED);

        jdbc.update("UPDATE products SET website_public_active=TRUE WHERE id=?", productIds.get(0));

        PriceCenterStateRepository.State invalidated = state.current();
        assertThat(invalidated.requestedGeneration()).isEqualTo(confirmedGeneration + 1);
        assertThat(invalidated.status()).isEqualTo(PriceCenterService.SyncStatus.SYNCING);

        PriceCenterSyncDispatcher localDispatcher =
                new PriceCenterSyncDispatcher(localSync, state, Runnable::run);
        PriceCenterService localPriceCenter =
                new PriceCenterService(jdbc, products, mappings, state, localDispatcher);
        new ProductFeedSender(localPriceCenter).tick();

        assertThat(state.current().status()).isEqualTo(PriceCenterService.SyncStatus.CONFIRMED);
        assertThat(state.current().requestedGeneration()).isEqualTo(confirmedGeneration + 2);
    }

    private void insertNewConfirmedMappingVersion() {
        long latestId = jdbc.queryForObject("INSERT INTO public_price_mapping_versions "
                        + "(mapping_version, status, confirmed_at, actor_operator_id, actor_login_code, actor_name) "
                        + "VALUES (?, 'CONFIRMED', now() + interval '2 minutes', ?, ?, ?) RETURNING id",
                Long.class, "pc-it-race-" + UUID.randomUUID().toString().substring(0, 8),
                operator.operatorId(), operator.loginCode(), operator.name());
        for (int i = 0; i < 18; i++) {
            jdbc.update("INSERT INTO public_price_mappings "
                            + "(mapping_version_id, public_item_id, product_id, selection_rule) "
                            + "VALUES (?, ?::uuid, ?, 'SINGLE')",
                    latestId, PriceCenterCatalog.items().get(i).publicItemId(), productIds.get(i));
        }
    }

    private Long insertExtraProduct(String marker) {
        return jdbc.queryForObject("INSERT INTO products "
                        + "(name, unit_price, unit, category, is_active, website_public_active) "
                        + "VALUES (?, 40, 'kg', 'PC-IT', TRUE, FALSE) RETURNING id",
                Long.class, "PC-IT-" + marker + "-" + UUID.randomUUID().toString().substring(0, 8));
    }

    private List<PriceCenterService.ProductImportRow> fullImportRows() {
        return jdbc.query("SELECT canonical_code,name,unit,is_active,unit_price,website_public_active,row_version "
                        + "FROM products ORDER BY id",
                (rs, rowNum) -> new PriceCenterService.ProductImportRow(
                        rs.getString("canonical_code"), rs.getString("name"), rs.getString("unit"),
                        rs.getBoolean("is_active"), rs.getBigDecimal("unit_price"),
                        rs.getBoolean("website_public_active"), rs.getLong("row_version")));
    }

    private void assertDatabaseMutationInvalidates(Runnable mutation) {
        jdbc.update("UPDATE website_price_center_sync_state SET status='CONFIRMED' WHERE id=1");
        long before = state.current().requestedGeneration();

        mutation.run();

        PriceCenterStateRepository.State after = state.current();
        assertThat(after.requestedGeneration()).isEqualTo(before + 1);
        assertThat(after.status()).isEqualTo(PriceCenterService.SyncStatus.SYNCING);
    }

    private void assertLateSnapshotMutationSupersedesOldRun(Runnable mutation) throws Exception {
        CatalogPublisher publisher = org.mockito.Mockito.mock(CatalogPublisher.class);
        PriceCenterSyncService localSync = new PriceCenterSyncService(jdbc, mappings, publisher, state, true);
        CountDownLatch postedSnapshot = new CountDownLatch(1);
        CountDownLatch releasePost = new CountDownLatch(1);
        PriceCenterMappingService.MappingSnapshot before = mappings.loadLatestConfirmed();
        when(publisher.post(anyString(), any(byte[].class), anyString(), anyLong()))
                .thenAnswer(invocation -> {
                    postedSnapshot.countDown();
                    releasePost.await(10, TimeUnit.SECONDS);
                    return new CatalogPublisher.PublisherResponse(200, new byte[0]);
                });
        when(publisher.get(anyString(), anyString(), anyLong()))
                .thenReturn(new CatalogPublisher.PublisherResponse(200, statusBody(before)));
        long generation = state.requestSync(operator);
        ExecutorService pool = Executors.newSingleThreadExecutor();
        Future<PriceCenterSyncService.SyncResult> future =
                pool.submit(() -> localSync.synchronize(operator, generation));

        try {
            assertThat(postedSnapshot.await(10, TimeUnit.SECONDS)).isTrue();
            mutation.run();
            assertThat(state.current().requestedGeneration()).isGreaterThan(generation);
            assertThat(state.current().status()).isEqualTo(PriceCenterService.SyncStatus.SYNCING);
            releasePost.countDown();

            assertThat(future.get(10, TimeUnit.SECONDS).status())
                    .isEqualTo(PriceCenterService.SyncStatus.SYNCING);
            assertThat(state.current().status()).isEqualTo(PriceCenterService.SyncStatus.SYNCING);
        } finally {
            releasePost.countDown();
            pool.shutdownNow();
            pool.awaitTermination(10, TimeUnit.SECONDS);
        }
    }

    private byte[] statusBody(PriceCenterMappingService.MappingSnapshot snapshot) throws Exception {
        List<Map<String, Object>> rows = new ArrayList<>();
        for (PriceCenterMappingService.MappingItem mapped : snapshot.items()) {
            PriceCenterCatalog.Item item = PriceCenterCatalog.items().stream()
                    .filter(candidate -> candidate.publicItemId().equals(mapped.publicItemId()))
                    .findFirst().orElseThrow();
            boolean requested = Boolean.TRUE.equals(mapped.websitePublicActive());
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("orderPublicItemId", item.publicItemId());
            row.put("websiteItemId", "web-" + item.slug());
            row.put("slug", item.slug());
            row.put("nameJa", item.nameJa());
            row.put("nameEn", "English");
            row.put("category", "metals");
            row.put("displayMode", "quote".equals(item.displayMode()) ? "reference" : item.displayMode());
            row.put("priceLow", mapped.unitPrice());
            row.put("priceHigh", mapped.unitPrice());
            row.put("unit", item.unit());
            row.put("effectiveDate", "2026-08-26");
            row.put("validUntil", null);
            row.put("active", requested);
            row.put("orderRequestedActive", requested);
            row.put("reasonCode", requested ? "active" : "requested_inactive");
            row.put("image", "/images/" + item.slug() + ".webp");
            row.put("imageSource", "catalog");
            row.put("imageCredit", null);
            row.put("imageStatus", "ready");
            row.put("sourceCount", 1);
            row.put("activeSourceCount", 1);
            row.put("sources", List.of(Map.of("id", mapped.canonicalCode(),
                    "name", mapped.productName(), "active", true)));
            row.put("sortOrder", item.sortOrder());
            row.put("adminUrl", "/admin?tab=public&item=" + item.publicItemId());
            rows.add(row);
        }
        return MAPPER.writeValueAsBytes(Map.of(
                "generatedAt", "2026-08-26T10:00:00+09:00",
                "items", rows,
                "productItems", productStatusRows()));
    }

    /**
     * 官网新 status 协议的商品级回执。旧固定 18 项仍一起返回，确保兼容层仍被解析；
     * 当前同步是否确认则只依据这里的 60 项商品级投影。
     */
    private List<Map<String, Object>> productStatusRows() {
        return jdbc.query("SELECT canonical_code, name, unit_price, unit, category, sort_order, "
                        + "website_display_name_ja, website_category, website_sort_order, is_active, "
                        + "website_display_mode, website_price_low, website_price_high "
                        + "FROM products WHERE website_public_active=TRUE "
                        + "ORDER BY COALESCE(website_sort_order, sort_order), id",
                (rs, rowNum) -> {
                    BigDecimal price = rs.getBigDecimal("unit_price");
                    long roundedPrice = price.setScale(0, RoundingMode.HALF_UP).longValueExact();
                    boolean active = rs.getBoolean("is_active") && roundedPrice > 0;
                    String reason = active ? "active" : roundedPrice <= 0 ? "invalid_price" : "inactive_source";
                    String code = rs.getString("canonical_code");
                    String displayName = rs.getString("website_display_name_ja");
                    String displayCategory = rs.getString("website_category");
                    Integer displaySort = (Integer) rs.getObject("website_sort_order");
                    String displayMode = rs.getString("website_display_mode");
                    Long rangeLow = rs.getObject("website_price_low", Long.class);
                    Long rangeHigh = rs.getObject("website_price_high", Long.class);
                    String unit = switch (rs.getString("unit")) {
                        case "kg" -> "kg";
                        case "本", "個", "台" -> "item";
                        default -> throw new IllegalStateException("测试商品单位不受 product feed 支持");
                    };
                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("sourceProductId", code);
                    row.put("websiteItemId", "web-product-" + code);
                    row.put("slug", "product-" + code);
                    row.put("nameJa", displayName == null || displayName.isBlank()
                            ? rs.getString("name") : displayName);
                    row.put("category", displayCategory == null || displayCategory.isBlank()
                            ? rs.getString("category") : displayCategory);
                    // wire v1.1: 忠実な官网は指定モードをそのまま投影する（range は専用列）
                    row.put("displayMode", displayMode);
                    row.put("priceLow", "range".equals(displayMode) ? rangeLow : roundedPrice);
                    row.put("priceHigh", "range".equals(displayMode) ? rangeHigh : roundedPrice);
                    row.put("unit", unit);
                    row.put("effectiveDate", "2026-08-26");
                    row.put("validUntil", null);
                    row.put("active", active);
                    row.put("orderRequestedActive", true);
                    row.put("reasonCode", reason);
                    row.put("image", "/images/" + code + ".webp");
                    row.put("imageSource", "catalog");
                    row.put("imageCredit", null);
                    row.put("imageStatus", "ready");
                    row.put("sortOrder", displaySort == null ? rs.getInt("sort_order") : displaySort);
                    row.put("adminUrl", "/admin?tab=public&item=" + code);
                    return row;
                });
    }
}
