package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@DisplayName("WebsiteCatalogStatusParser: 官网 signed status DTO")
class WebsiteCatalogStatusParserTest {
    private static final ObjectMapper MAPPER = new ObjectMapper();

    private byte[] statusBody() throws Exception {
        List<Map<String, Object>> items = new ArrayList<>();
        for (int index = 0; index < PriceCenterCatalog.items().size(); index++) {
            PriceCenterCatalog.Item item = PriceCenterCatalog.items().get(index);
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("orderPublicItemId", item.publicItemId());
            row.put("websiteItemId", "web-" + item.slug());
            row.put("slug", item.slug());
            row.put("nameJa", item.nameJa());
            row.put("nameEn", "English");
            row.put("category", "metals");
            row.put("displayMode", item.displayMode());
            row.put("priceLow", 100);
            row.put("priceHigh", 100);
            row.put("unit", "kg");
            row.put("effectiveDate", "2026-08-26");
            row.put("validUntil", null);
            row.put("active", true);
            row.put("orderRequestedActive", true);
            row.put("reasonCode", "active");
            row.put("image", "/images/" + item.slug() + ".webp");
            row.put("imageSource", "catalog");
            row.put("imageCredit", null);
            row.put("imageStatus", "ready");
            row.put("sourceCount", 1);
            row.put("activeSourceCount", 1);
            row.put("sources", List.of(Map.of(
                    "id", "prod-%05d".formatted(index + 1),
                    "name", "商品", "active", true)));
            row.put("sortOrder", item.sortOrder());
            row.put("adminUrl", "/admin?tab=public&item=" + item.publicItemId());
            items.add(row);
        }
        return MAPPER.writeValueAsBytes(Map.of("generatedAt", "2026-08-26T10:00:00+09:00", "items", items));
    }

    @Test
    @DisplayName("固定 18 項、reasonCode、画像と管理画面深リンクを構造化して読む")
    void parsesCompleteStatusWithImageAndAdminUrl() throws Exception {
        WebsiteCatalogStatusParser.Status status = WebsiteCatalogStatusParser.parse(statusBody());

        assertThat(status.items()).hasSize(18);
        WebsiteCatalogStatusParser.Item first = status.items().get(0);
        assertThat(first.reasonCode()).isEqualTo(WebsiteCatalogStatusParser.ReasonCode.ACTIVE);
        assertThat(first.image()).endsWith("iron-scrap.webp");
        assertThat(first.adminUrl()).isEqualTo(
                "/admin?tab=public&item=8536d12a-7c89-5437-ae20-08d9eb4a9600");
    }

    @Test
    @DisplayName("固定 18 項 source は mapping fixture と同じ canonical code で逐项唯一")
    void completeStatusUsesUniqueCanonicalSources() throws Exception {
        WebsiteCatalogStatusParser.Status status = WebsiteCatalogStatusParser.parse(statusBody());

        assertThat(status.items().stream()
                .map(item -> item.sources().get(0).id())
                .toList())
                .containsExactly(java.util.stream.IntStream.rangeClosed(1, 18)
                        .mapToObj(index -> "prod-%05d".formatted(index))
                        .toArray(String[]::new))
                .doesNotHaveDuplicates();
    }

    @Test
    @DisplayName("官网の reasonCode をそのまま enum 化し、注文側で source 判定を再実装しない")
    void consumesWebsiteReasonCodes() throws Exception {
        byte[] body = statusBody();
        String json = new String(body, java.nio.charset.StandardCharsets.UTF_8)
                .replaceFirst("\"reasonCode\":\"active\"", "\"reasonCode\":\"duplicate_source\"");
        WebsiteCatalogStatusParser.Status status = WebsiteCatalogStatusParser.parse(
                json.getBytes(java.nio.charset.StandardCharsets.UTF_8));
        assertThat(status.items().get(0).reasonCode())
                .isEqualTo(WebsiteCatalogStatusParser.ReasonCode.DUPLICATE_SOURCE);
    }

    @Test
    @DisplayName("新商品级状态与旧固定 18 项状态并存，来源以 canonical code 为键")
    void parsesAdditiveProductLevelStatus() throws Exception {
        Map<String, Object> root = MAPPER.readValue(statusBody(), Map.class);
        Map<String, Object> product = new LinkedHashMap<>();
        product.put("sourceProductId", "prod-00001");
        product.put("websiteItemId", "101");
        product.put("slug", "order-product-test");
        product.put("nameJa", "鉄くず（持込）");
        product.put("category", "鉄スクラップ");
        product.put("priceLow", 43);
        product.put("priceHigh", 43);
        product.put("unit", "kg");
        product.put("effectiveDate", "2026-08-26");
        product.put("validUntil", null);
        product.put("active", true);
        product.put("orderRequestedActive", true);
        product.put("reasonCode", "active");
        product.put("image", "/materials/iron.webp");
        product.put("imageSource", "");
        product.put("imageCredit", "");
        product.put("imageStatus", "ready");
        product.put("sortOrder", 5);
        product.put("adminUrl", "/admin?tab=public&item=101");
        root.put("productItems", List.of(product));

        WebsiteCatalogStatusParser.Status status = WebsiteCatalogStatusParser.parse(
                MAPPER.writeValueAsBytes(root));

        assertThat(status.productItems()).containsExactly(new WebsiteCatalogStatusParser.ProductItem(
                "prod-00001", "101", "order-product-test", "鉄くず（持込）", "鉄スクラップ",
                // displayMode: この本文（wire v1.1 以前の形）には無い → null のまま保持し、
                // displayModeOrDefault() が reference へ倒す
                null,
                new java.math.BigDecimal("43"), new java.math.BigDecimal("43"), "kg", "2026-08-26",
                null, true, true, WebsiteCatalogStatusParser.ProductReasonCode.ACTIVE,
                "/materials/iron.webp", "", "", WebsiteCatalogStatusParser.ImageStatus.READY,
                5, "/admin?tab=public&item=101"));
        assertThat(status.productItems().getFirst().displayModeOrDefault()).isEqualTo("reference");
    }

    @Test
    @DisplayName("wire v1.1: displayMode は原文のまま保持し、未知の値でも整包を落とさない")
    void keepsUnknownDisplayModeForPerProductIsolation() throws Exception {
        Map<String, Object> root = MAPPER.readValue(statusBody(), Map.class);
        Map<String, Object> product = new java.util.LinkedHashMap<>();
        product.put("sourceProductId", "prod-00002");
        product.put("websiteItemId", "102");
        product.put("slug", "order-product-quote");
        product.put("nameJa", "超硬");
        product.put("category", "非鉄金属");
        product.put("displayMode", "market");   // 官网が将来第5のモードを足した想定
        product.put("priceLow", null);
        product.put("priceHigh", null);
        product.put("unit", "kg");
        product.put("effectiveDate", "2026-08-30");
        product.put("validUntil", null);
        product.put("active", true);
        product.put("orderRequestedActive", true);
        product.put("reasonCode", "active");
        product.put("image", "");
        product.put("imageSource", "");
        product.put("imageCredit", "");
        product.put("imageStatus", "missing");
        product.put("sortOrder", 6);
        product.put("adminUrl", "/admin?tab=public&item=102");
        root.put("productItems", List.of(product));

        WebsiteCatalogStatusParser.Status status = WebsiteCatalogStatusParser.parse(
                MAPPER.writeValueAsBytes(root));

        // 例外で整包を落とすと、官网の新モード導入日に全商品が RETRYING になる。
        // 未知値は保持し、逐品投影がその商品だけ MISMATCH にする（隔離の哲学）。
        assertThat(status.productItems().getFirst().displayMode()).isEqualTo("market");
        assertThat(status.productItems().getFirst().displayModeOrDefault()).isEqualTo("market");
    }

    @Test
    @DisplayName("HTTP 2xx 本文でも 18 項未満なら確認扱いにしない")
    void rejectsIncompleteStatus() throws Exception {
        Map<String, Object> root = MAPPER.readValue(statusBody(), Map.class);
        ((List<?>) root.get("items")).remove(0);

        assertThatThrownBy(() -> WebsiteCatalogStatusParser.parse(MAPPER.writeValueAsBytes(root)))
                .isInstanceOf(WebsiteCatalogStatusParser.InvalidStatusException.class)
                .hasMessageContaining("18");
    }
}
