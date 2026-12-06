package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.CurrentActor;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.InOrder;
import org.mockito.Mockito;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;

import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@DisplayName("PriceCenterSyncService: 商品级完整快照、signed status 确认与五分钟自愈")
class PriceCenterSyncServiceTest {
    private static final ObjectMapper MAPPER = new ObjectMapper();
    private JdbcTemplate jdbc;
    private PriceCenterMappingService mappings;
    private CatalogPublisher publisher;
    private PriceCenterStateRepository state;
    private PriceCenterSyncService service;
    private CurrentActor actor;

    @BeforeEach
    void setUp() throws Exception {
        jdbc = Mockito.mock(JdbcTemplate.class);
        mappings = Mockito.mock(PriceCenterMappingService.class);
        publisher = Mockito.mock(CatalogPublisher.class);
        state = Mockito.mock(PriceCenterStateRepository.class);
        service = new PriceCenterSyncService(jdbc, mappings, publisher, state, true);
        actor = new CurrentActor(7L, "operator-7", "真实员工", "OPERATOR", Set.of());
        when(jdbc.queryForObject(anyString(), org.mockito.ArgumentMatchers.eq(Long.class)))
                .thenReturn(1L);
        when(jdbc.query(org.mockito.ArgumentMatchers.eq(PriceCenterSyncService.SELECT_ALL_PRODUCTS),
                any(RowMapper.class))).thenReturn(productRows());
        when(jdbc.query(org.mockito.ArgumentMatchers.eq(PriceCenterSyncService.SELECT_PUBLIC_PRODUCTS),
                any(RowMapper.class))).thenReturn(publicProductControls());
        when(publisher.post(anyString(), any(byte[].class), anyString(), anyLong()))
                .thenReturn(new CatalogPublisher.PublisherResponse(200, new byte[0]));
        when(publisher.get(anyString(), anyString(), anyLong()))
                .thenReturn(new CatalogPublisher.PublisherResponse(200, statusBody(true)));
        when(state.recordRemoteStatus(any(), anyLong(), any())).thenReturn(true);
        when(state.markProductConfirmed(any(), anyLong(), anyLong())).thenReturn(true);
        when(state.markProductConfirmedWithMismatch(any(), anyLong(), anyLong(),
                org.mockito.ArgumentMatchers.anyInt())).thenReturn(true);
        when(state.markRetrying(any(), anyLong(), anyString(), anyString())).thenReturn(true);
    }

    private static List<ProductFeedWireBuilder.ProductRow> productRows() {
        List<ProductFeedWireBuilder.ProductRow> rows = new ArrayList<>();
        for (int i = 0; i < 18; i++) {
            rows.add(new ProductFeedWireBuilder.ProductRow(i + 1L, "prod-%05d".formatted(i + 1),
                    "商品" + i, BigDecimal.valueOf(100), "kg", "金属", i,
                    true, false, 2L, LocalDateTime.of(2026, 8, 26, 10, 0)));
        }
        return rows;
    }

    private static PriceCenterMappingService.MappingSnapshot validMapping(boolean requested) {
        List<PriceCenterMappingService.MappingRow> rows = new ArrayList<>();
        long productId = 1;
        for (PriceCenterCatalog.Item item : PriceCenterCatalog.items()) {
            long currentProductId = productId++;
            rows.add(new PriceCenterMappingService.MappingRow("v", item.publicItemId(), "SINGLE",
                    currentProductId, true, "prod-%05d".formatted(currentProductId), "商品", "kg",
                    requested, BigDecimal.valueOf(100)));
        }
        return PriceCenterMappingService.validate("v", rows);
    }

    private static List<ProductFeedWireBuilder.PublicProductControl> publicProductControls() {
        return productRows().stream().map(row -> new ProductFeedWireBuilder.PublicProductControl(
                row.canonicalCode(), true, row.sortOrder(), row.nameJa(), row.category())).toList();
    }

    private static byte[] statusBody(boolean requested) throws Exception {
        List<Map<String, Object>> rows = new ArrayList<>();
        for (int i = 0; i < PriceCenterCatalog.items().size(); i++) {
            PriceCenterCatalog.Item item = PriceCenterCatalog.items().get(i);
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("orderPublicItemId", item.publicItemId());
            row.put("websiteItemId", "web-" + item.slug());
            row.put("slug", item.slug());
            row.put("nameJa", item.nameJa());
            row.put("nameEn", "English");
            row.put("category", "metals");
            row.put("displayMode", "quote".equals(item.displayMode()) ? "reference" : item.displayMode());
            row.put("priceLow", 100);
            row.put("priceHigh", 100);
            row.put("unit", "kg");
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
            row.put("sources", List.of(Map.of(
                    "id", "prod-%05d".formatted(i + 1), "name", "商品", "active", true)));
            row.put("sortOrder", item.sortOrder());
            row.put("adminUrl", "/admin?tab=public&item=" + item.publicItemId());
            rows.add(row);
        }
        List<Map<String, Object>> productRows = new ArrayList<>();
        for (int i = 0; i < 18; i++) {
            Map<String, Object> product = new LinkedHashMap<>();
            product.put("sourceProductId", "prod-%05d".formatted(i + 1));
            product.put("websiteItemId", "product-web-" + (i + 1));
            product.put("slug", "order-product-" + (i + 1));
            product.put("nameJa", "商品" + i);
            product.put("category", "金属");
            product.put("priceLow", 100);
            product.put("priceHigh", 100);
            product.put("unit", "kg");
            product.put("effectiveDate", "2026-08-26");
            product.put("validUntil", null);
            product.put("active", requested);
            product.put("orderRequestedActive", requested);
            product.put("reasonCode", requested ? "active" : "requested_inactive");
            product.put("image", "/images/product-" + (i + 1) + ".webp");
            product.put("imageSource", "catalog");
            product.put("imageCredit", "");
            product.put("imageStatus", "ready");
            product.put("sortOrder", i);
            product.put("adminUrl", "/admin?tab=public&item=product-" + (i + 1));
            productRows.add(product);
        }
        return MAPPER.writeValueAsBytes(Map.of("generatedAt", "2026-08-26T10:00:00+09:00",
                "items", rows, "productItems", productRows));
    }

    @Test
    @DisplayName("商品级官网控制未明确开启时，不得向官网发送完整商品快照")
    void productPublicControlIsFailClosedByDefault() {
        PriceCenterSyncService disabledByDefault =
                new PriceCenterSyncService(jdbc, mappings, publisher, state);

        PriceCenterSyncService.SyncResult result = disabledByDefault.synchronize(actor, 1L);

        assertThat(result.status()).isEqualTo(PriceCenterService.SyncStatus.RETRYING);
        assertThat(result.errorCode())
                .isEqualTo(PriceCenterService.ErrorCode.PRODUCT_PUBLIC_CONTROL_DISABLED);
        verify(publisher, never()).post(anyString(), any(byte[].class), anyString(), anyLong());
        verify(publisher, never()).get(anyString(), anyString(), anyLong());
        verify(state).markRetrying(actor, 1L, "PRODUCT_PUBLIC_CONTROL_DISABLED",
                "商品级官网公开控制尚未启用，完整快照未发送");
    }

    @Test
    @DisplayName("POST 完整产品快照和商品级公开控制，再以 signed GET DTO 确认")
    void fullSnapshotIsConfirmedOnlyAfterStatusDto() throws Exception {
        PriceCenterSyncService.SyncResult result = service.synchronize(actor, 1L);

        assertThat(result.status()).isEqualTo(PriceCenterService.SyncStatus.CONFIRMED);
        ArgumentCaptor<byte[]> body = ArgumentCaptor.forClass(byte[].class);
        verify(publisher).post(org.mockito.ArgumentMatchers.eq(PriceCenterSyncService.PRODUCT_FEED_PATH),
                body.capture(), anyString(), anyLong());
        JsonNode root = MAPPER.readTree(body.getValue());
        assertThat(root.path("items")).hasSize(18);
        assertThat(root.path("publicProducts")).hasSize(18);
        assertThat(root.path("publicProducts").findValues("active"))
                .allMatch(JsonNode::isBoolean);
        verify(publisher).get(org.mockito.ArgumentMatchers.eq(PriceCenterSyncService.STATUS_PATH),
                anyString(), anyLong());
        InOrder order = Mockito.inOrder(state);
        order.verify(state).recordRemoteStatus(any(), org.mockito.ArgumentMatchers.eq(1L), any());
        order.verify(state).markProductConfirmed(actor, 1L, 1L);
        verify(state, never()).markRetrying(any(), anyLong(), anyString(), anyString());
    }

    @Test
    @DisplayName("HTTP 2xx 但 status 尚未应用要求状态时记录 RETRYING，不假定完成")
    void twoHundredIsNotConfirmationWhenStatusDoesNotMatch() throws Exception {
        when(publisher.get(anyString(), anyString(), anyLong()))
                .thenReturn(new CatalogPublisher.PublisherResponse(200, statusBody(false)));

        PriceCenterSyncService.SyncResult result = service.synchronize(actor, 1L);

        assertThat(result.errorCode()).isEqualTo(PriceCenterService.ErrorCode.STATUS_NOT_APPLIED);
        verify(state).markRetrying(actor, 1L, "STATUS_NOT_APPLIED", "官网状态尚未应用最新的商品级公开控制");
        verify(state, never()).markProductConfirmed(any(), anyLong(), anyLong());
    }

    @Test
    @DisplayName("【V67 隔離】1 商品の価格失配は、その商品だけ MISMATCH — 他 17 商品は MATCHED のまま全局 CONFIRMED")
    void staleWebsitePriceDegradesToThatOneProduct() throws Exception {
        // 旧挙動（〜V66）は markRetrying(STATUS_PROJECTION_MISMATCH) で全商品が「待重试」
        // になった — 2026-08-30 の超硬事故の形。意図的な仕様変更。
        JsonNode staleRoot = MAPPER.readTree(statusBody(true));
        ((com.fasterxml.jackson.databind.node.ObjectNode) staleRoot.path("productItems").get(0))
                .put("priceLow", 99).put("priceHigh", 99);
        when(publisher.get(anyString(), anyString(), anyLong()))
                .thenReturn(new CatalogPublisher.PublisherResponse(200,
                        MAPPER.writeValueAsBytes(staleRoot)));

        PriceCenterSyncService.SyncResult result = service.synchronize(actor, 1L);

        assertThat(result.status()).isEqualTo(PriceCenterService.SyncStatus.CONFIRMED);
        assertThat(result.errorCode())
                .isEqualTo(PriceCenterService.ErrorCode.PRODUCT_PROJECTION_MISMATCH);
        ArgumentCaptor<Map<String, PriceCenterStateRepository.ProductProjectionOutcome>> outcomes =
                ArgumentCaptor.forClass(Map.class);
        verify(state).recordRemoteStatus(any(), org.mockito.ArgumentMatchers.eq(1L), outcomes.capture());
        assertThat(outcomes.getValue().get("prod-00001").matched()).isFalse();
        assertThat(outcomes.getValue().get("prod-00001").mismatchCode()).isEqualTo("PRICE_MISMATCH");
        assertThat(outcomes.getValue().entrySet().stream()
                .filter(entry -> !entry.getKey().equals("prod-00001"))
                .allMatch(entry -> entry.getValue().matched())).isTrue();
        verify(state).markProductConfirmedWithMismatch(actor, 1L, 1L, 1);
        verify(state, never()).markProductConfirmed(any(), anyLong(), anyLong());
        verify(state, never()).markRetrying(any(), anyLong(), anyString(), anyString());
    }

    @Test
    @DisplayName("官网商品 sourceProductId 错误即使价格相同，也不得确认本次快照")
    void wrongSourceWithSamePriceIsNotConfirmed() throws Exception {
        JsonNode root = MAPPER.readTree(statusBody(true));
        ((com.fasterxml.jackson.databind.node.ObjectNode) root.path("productItems").get(0))
                .put("sourceProductId", "prod-99999");
        when(publisher.get(anyString(), anyString(), anyLong()))
                .thenReturn(new CatalogPublisher.PublisherResponse(200, MAPPER.writeValueAsBytes(root)));

        PriceCenterSyncService.SyncResult result = service.synchronize(actor, 1L);

        assertThat(result.errorCode())
                .isEqualTo(PriceCenterService.ErrorCode.STATUS_NOT_APPLIED);
        verify(state, never()).markProductConfirmed(any(), anyLong(), anyLong());
    }

    @Test
    @DisplayName("【V67 隔離】官网排序不一致は SORT_ORDER_MISMATCH として逐品降級（全局は CONFIRMED+件数）")
    void inconsistentSortOrderDegradesToThatProduct() throws Exception {
        JsonNode root = MAPPER.readTree(statusBody(true));
        ((com.fasterxml.jackson.databind.node.ObjectNode) root.path("productItems").get(0))
                .put("sortOrder", 999);
        when(publisher.get(anyString(), anyString(), anyLong()))
                .thenReturn(new CatalogPublisher.PublisherResponse(200, MAPPER.writeValueAsBytes(root)));

        PriceCenterSyncService.SyncResult result = service.synchronize(actor, 1L);

        assertThat(result.errorCode())
                .isEqualTo(PriceCenterService.ErrorCode.PRODUCT_PROJECTION_MISMATCH);
        ArgumentCaptor<Map<String, PriceCenterStateRepository.ProductProjectionOutcome>> outcomes =
                ArgumentCaptor.forClass(Map.class);
        verify(state).recordRemoteStatus(any(), anyLong(), outcomes.capture());
        assertThat(outcomes.getValue().get("prod-00001").mismatchCode()).isEqualTo("SORT_ORDER_MISMATCH");
        verify(state, never()).markProductConfirmed(any(), anyLong(), anyLong());
    }

    @Test
    @DisplayName("一次失败进入 RETRYING；下一次同一完整路径成功后自愈 CONFIRMED")
    void nextFiveMinuteRunSelfHeals() {
        when(publisher.post(anyString(), any(byte[].class), anyString(), anyLong()))
                .thenReturn(new CatalogPublisher.PublisherResponse(503, new byte[0]))
                .thenReturn(new CatalogPublisher.PublisherResponse(200, new byte[0]));

        assertThat(service.synchronize(null, 1L).status()).isEqualTo(PriceCenterService.SyncStatus.RETRYING);
        assertThat(service.synchronize(null, 2L).status()).isEqualTo(PriceCenterService.SyncStatus.CONFIRMED);

        verify(state).markRetrying(null, 1L, "FEED_HTTP_REJECTED", "官网 product feed 未接受完整快照");
        verify(state).markProductConfirmed(org.mockito.ArgumentMatchers.isNull(),
                org.mockito.ArgumentMatchers.eq(2L), org.mockito.ArgumentMatchers.eq(1L));
    }

    @Test
    @DisplayName("没有商品要求官网公开时仍发送完整快照，并确认空公开集合")
    void noPublicProductsSendsAnEmptyProductControlSnapshot() throws Exception {
        when(jdbc.query(org.mockito.ArgumentMatchers.eq(PriceCenterSyncService.SELECT_PUBLIC_PRODUCTS),
                any(RowMapper.class))).thenReturn(List.of());
        when(publisher.get(anyString(), anyString(), anyLong()))
                .thenReturn(new CatalogPublisher.PublisherResponse(200, statusBody(false)));

        PriceCenterSyncService.SyncResult result = service.synchronize(actor, 1L);

        ArgumentCaptor<byte[]> body = ArgumentCaptor.forClass(byte[].class);
        verify(publisher).post(anyString(), body.capture(), anyString(), anyLong());
        assertThat(MAPPER.readTree(body.getValue()).path("publicProducts")).isEmpty();
        assertThat(result.status()).isEqualTo(PriceCenterService.SyncStatus.CONFIRMED);
    }

    @Test
    @DisplayName("【V67 隔離】官网单位不一致は UNIT_MISMATCH として逐品降級（クリーン確認はしない）")
    void unitMismatchDegradesToThatProduct() throws Exception {
        List<ProductFeedWireBuilder.ProductRow> rows = new ArrayList<>(productRows());
        ProductFeedWireBuilder.ProductRow first = rows.getFirst();
        rows.set(0, new ProductFeedWireBuilder.ProductRow(first.id(), first.canonicalCode(), first.nameJa(),
                first.unitPrice(), "本", first.category(), first.sortOrder(), first.isActive(),
                first.autoCreated(), first.rowVersion(), first.updatedAt()));
        when(jdbc.query(org.mockito.ArgumentMatchers.eq(PriceCenterSyncService.SELECT_ALL_PRODUCTS),
                any(RowMapper.class))).thenReturn(rows);

        PriceCenterSyncService.SyncResult result = service.synchronize(actor, 1L);

        assertThat(result.errorCode()).isEqualTo(PriceCenterService.ErrorCode.PRODUCT_PROJECTION_MISMATCH);
        ArgumentCaptor<Map<String, PriceCenterStateRepository.ProductProjectionOutcome>> outcomes =
                ArgumentCaptor.forClass(Map.class);
        verify(state).recordRemoteStatus(any(), anyLong(), outcomes.capture());
        assertThat(outcomes.getValue().get("prod-00001").mismatchCode()).isEqualTo("UNIT_MISMATCH");
        verify(state, never()).markProductConfirmed(any(), anyLong(), anyLong());
    }

    // ---- wire v1.1: 展示方式ごとの投影行列 --------------------------------

    private void stubFirstControl(String displayMode, Long low, Long high) {
        List<ProductFeedWireBuilder.PublicProductControl> controls =
                new ArrayList<>(publicProductControls());
        ProductFeedWireBuilder.PublicProductControl first = controls.getFirst();
        controls.set(0, new ProductFeedWireBuilder.PublicProductControl(first.sourceProductId(), true,
                first.sortOrder(), first.displayNameJa(), first.category(), displayMode, low, high));
        when(jdbc.query(org.mockito.ArgumentMatchers.eq(PriceCenterSyncService.SELECT_PUBLIC_PRODUCTS),
                any(RowMapper.class))).thenReturn(controls);
    }

    private void stubRemoteFirstProduct(String displayMode, Integer low, Integer high) throws Exception {
        JsonNode root = MAPPER.readTree(statusBody(true));
        com.fasterxml.jackson.databind.node.ObjectNode product =
                (com.fasterxml.jackson.databind.node.ObjectNode) root.path("productItems").get(0);
        if (displayMode == null) product.remove("displayMode"); else product.put("displayMode", displayMode);
        if (low == null) product.putNull("priceLow"); else product.put("priceLow", low);
        if (high == null) product.putNull("priceHigh"); else product.put("priceHigh", high);
        when(publisher.get(anyString(), anyString(), anyLong()))
                .thenReturn(new CatalogPublisher.PublisherResponse(200, MAPPER.writeValueAsBytes(root)));
    }

    @Test
    @DisplayName("range: wire に両値が載り、官网が同じ区間を返せばクリーン CONFIRMED")
    void rangeModeConfirmsWhenWebsiteEchoesTheRange() throws Exception {
        stubFirstControl("range", 400L, 900L);
        stubRemoteFirstProduct("range", 400, 900);

        PriceCenterSyncService.SyncResult result = service.synchronize(actor, 1L);

        assertThat(result.status()).isEqualTo(PriceCenterService.SyncStatus.CONFIRMED);
        assertThat(result.errorCode()).isNull();
        ArgumentCaptor<byte[]> body = ArgumentCaptor.forClass(byte[].class);
        verify(publisher).post(anyString(), body.capture(), anyString(), anyLong());
        JsonNode sent = MAPPER.readTree(body.getValue()).path("publicProducts").get(0);
        assertThat(sent.path("displayMode").asText()).isEqualTo("range");
        assertThat(sent.path("priceLow").asInt()).isEqualTo(400);
        assertThat(sent.path("priceHigh").asInt()).isEqualTo(900);
        verify(state).markProductConfirmed(actor, 1L, 1L);
    }

    @Test
    @DisplayName("range: 官网の上限が食い違えば RANGE_MISMATCH としてその商品だけ降級")
    void rangeMismatchDegradesToThatProduct() throws Exception {
        stubFirstControl("range", 400L, 900L);
        stubRemoteFirstProduct("range", 400, 800);

        PriceCenterSyncService.SyncResult result = service.synchronize(actor, 1L);

        assertThat(result.errorCode()).isEqualTo(PriceCenterService.ErrorCode.PRODUCT_PROJECTION_MISMATCH);
        ArgumentCaptor<Map<String, PriceCenterStateRepository.ProductProjectionOutcome>> outcomes =
                ArgumentCaptor.forClass(Map.class);
        verify(state).recordRemoteStatus(any(), anyLong(), outcomes.capture());
        assertThat(outcomes.getValue().get("prod-00001").mismatchCode()).isEqualTo("RANGE_MISMATCH");
    }

    @Test
    @DisplayName("quote: 官网が価格 null を返しても照合し、価格は比較しない（要相談に数字は無い）")
    void quoteSkipsPriceComparison() throws Exception {
        stubFirstControl("quote", null, null);
        stubRemoteFirstProduct("quote", null, null);

        PriceCenterSyncService.SyncResult result = service.synchronize(actor, 1L);

        assertThat(result.status()).isEqualTo(PriceCenterService.SyncStatus.CONFIRMED);
        assertThat(result.errorCode()).isNull();
        verify(state).markProductConfirmed(actor, 1L, 1L);
    }

    @Test
    @DisplayName("展示方式が官网で未生効なら DISPLAY_MODE_MISMATCH としてその商品だけ降級")
    void displayModeMismatchIsPerProduct() throws Exception {
        stubFirstControl("quote", null, null);
        stubRemoteFirstProduct(null, 100, 100); // 官网は旧値 reference のまま（キー欠損=reference）

        PriceCenterSyncService.SyncResult result = service.synchronize(actor, 1L);

        assertThat(result.errorCode()).isEqualTo(PriceCenterService.ErrorCode.PRODUCT_PROJECTION_MISMATCH);
        ArgumentCaptor<Map<String, PriceCenterStateRepository.ProductProjectionOutcome>> outcomes =
                ArgumentCaptor.forClass(Map.class);
        verify(state).recordRemoteStatus(any(), anyLong(), outcomes.capture());
        assertThat(outcomes.getValue().get("prod-00001").mismatchCode()).isEqualTo("DISPLAY_MODE_MISMATCH");
        assertThat(outcomes.getValue().get("prod-00002").matched()).isTrue();
    }

    @Test
    @DisplayName("【V67 隔離】伝送障害は逐品状態に一切触れない（行級は前回の判定を保持する）")
    void transportFailureDoesNotTouchPerProductRows() {
        when(publisher.post(anyString(), any(byte[].class), anyString(), anyLong()))
                .thenThrow(new CatalogPublisher.PublisherTransportException(
                        "boom", new java.io.IOException()));

        PriceCenterSyncService.SyncResult result = service.synchronize(actor, 1L);

        assertThat(result.status()).isEqualTo(PriceCenterService.SyncStatus.RETRYING);
        verify(state, never()).recordRemoteStatus(any(), anyLong(), any());
        verify(state, never()).markProductConfirmedWithMismatch(any(), anyLong(), anyLong(),
                org.mockito.ArgumentMatchers.anyInt());
    }

    @Test
    @DisplayName("传输异常的原始消息即使含凭据，也只写稳定码与安全摘要")
    void transportFailureNeverPersistsExceptionMessage() {
        when(publisher.post(anyString(), any(byte[].class), anyString(), anyLong()))
                .thenThrow(new CatalogPublisher.PublisherTransportException(
                        "https://user:secret@example.test private response", new java.io.IOException()));

        service.synchronize(actor, 1L);

        ArgumentCaptor<String> code = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<String> summary = ArgumentCaptor.forClass(String.class);
        verify(state).markRetrying(org.mockito.ArgumentMatchers.eq(actor),
                org.mockito.ArgumentMatchers.eq(1L), code.capture(), summary.capture());
        assertThat(code.getValue()).isEqualTo("TRANSPORT_ERROR");
        assertThat(summary.getValue()).isEqualTo("官网连接暂时失败，系统会自动重试")
                .doesNotContain("secret").doesNotContain("response");
    }

    @Test
    @DisplayName("产品 RowMapper 保留 is_active 的 SQL NULL，不误转为 false")
    void productRowMapperKeepsNullIsActive() throws SQLException {
        ProductFeedWireBuilder.ProductRow row = PriceCenterSyncService.PRODUCT_ROW.mapRow(
                productResultSet(null, false), 0);

        assertThat(row.isActive()).isNull();
    }

    @Test
    @DisplayName("产品 RowMapper 原样读取非空 is_active 与 auto_created")
    void productRowMapperReadsBooleanValues() throws SQLException {
        ProductFeedWireBuilder.ProductRow row = PriceCenterSyncService.PRODUCT_ROW.mapRow(
                productResultSet(true, true), 0);

        assertThat(row.isActive()).isTrue();
        assertThat(row.autoCreated()).isTrue();
    }

    private static ResultSet productResultSet(Boolean isActive, boolean autoCreated) throws SQLException {
        ResultSet rs = Mockito.mock(ResultSet.class);
        when(rs.getLong("id")).thenReturn(1L);
        when(rs.getString("canonical_code")).thenReturn("prod-00001");
        when(rs.getString("name")).thenReturn("銅線");
        when(rs.getBigDecimal("unit_price")).thenReturn(new BigDecimal("120.00"));
        when(rs.getString("unit")).thenReturn("kg");
        when(rs.getString("category")).thenReturn("非鉄金属");
        when(rs.getInt("sort_order")).thenReturn(0);
        when(rs.getObject("is_active", Boolean.class)).thenReturn(isActive);
        when(rs.getBoolean("auto_created")).thenReturn(autoCreated);
        when(rs.getLong("row_version")).thenReturn(0L);
        when(rs.getObject("updated_at", LocalDateTime.class))
                .thenReturn(LocalDateTime.of(2026, 8, 22, 10, 0));
        return rs;
    }
}
