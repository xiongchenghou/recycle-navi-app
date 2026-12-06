package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/** 官网 signed status 本文の厳格な DTO パーサ。HTTP 2xx だけでは確認済みにしない。 */
public final class WebsiteCatalogStatusParser {
    private static final ObjectMapper MAPPER = new ObjectMapper();

    private WebsiteCatalogStatusParser() {
    }

    public static Status parse(byte[] raw) {
        try {
            JsonNode root = MAPPER.readTree(raw);
            String generatedAt = text(root, "generatedAt");
            JsonNode nodes = root.path("items");
            if (!nodes.isArray() || nodes.size() != 18) {
                throw new InvalidStatusException("官网 status items は固定 18 項でなければなりません");
            }
            Map<String, Item> byId = new HashMap<>();
            for (JsonNode node : nodes) {
                Item item = parseItem(node);
                if (!PriceCenterCatalog.publicItemIds().contains(item.orderPublicItemId())) {
                    throw new InvalidStatusException("官网 status に未知の publicItemId があります");
                }
                if (byId.put(item.orderPublicItemId(), item) != null) {
                    throw new InvalidStatusException("官网 status に重複 publicItemId があります");
                }
            }
            if (!byId.keySet().equals(PriceCenterCatalog.publicItemIds())) {
                throw new InvalidStatusException("官网 status の固定 18 項が不完整です");
            }
            List<Item> ordered = PriceCenterCatalog.items().stream()
                    .map(contract -> byId.get(contract.publicItemId())).toList();
            List<ProductItem> productItems = parseProductItems(root.path("productItems"));
            return new Status(generatedAt, ordered, productItems);
        } catch (InvalidStatusException e) {
            throw e;
        } catch (IOException | RuntimeException e) {
            throw new InvalidStatusException("官网 status DTO を安全に解析できません", e);
        }
    }

    private static Item parseItem(JsonNode node) {
        if (!node.has("validUntil") || !node.get("validUntil").isNull()) {
            throw new InvalidStatusException("validUntil は null でなければなりません");
        }
        List<Source> sources = new ArrayList<>();
        JsonNode sourceNodes = node.path("sources");
        if (!sourceNodes.isArray()) throw new InvalidStatusException("sources が配列ではありません");
        for (JsonNode source : sourceNodes) {
            sources.add(new Source(text(source, "id"), text(source, "name"), bool(source, "active")));
        }
        return new Item(text(node, "orderPublicItemId"), text(node, "websiteItemId"),
                text(node, "slug"), text(node, "nameJa"), nullableText(node, "nameEn"),
                text(node, "category"), text(node, "displayMode"), decimal(node, "priceLow"),
                decimal(node, "priceHigh"), text(node, "unit"), text(node, "effectiveDate"),
                nullableText(node, "validUntil"), bool(node, "active"), bool(node, "orderRequestedActive"),
                ReasonCode.from(text(node, "reasonCode")), nullableText(node, "image"),
                nullableText(node, "imageSource"), nullableText(node, "imageCredit"),
                ImageStatus.from(text(node, "imageStatus")), integer(node, "sourceCount"),
                integer(node, "activeSourceCount"), List.copyOf(sources), integer(node, "sortOrder"),
                text(node, "adminUrl"));
    }

    private static List<ProductItem> parseProductItems(JsonNode nodes) {
        if (nodes.isMissingNode() || nodes.isNull()) return List.of();
        if (!nodes.isArray()) {
            throw new InvalidStatusException("productItems が配列ではありません");
        }
        Map<String, ProductItem> bySourceId = new HashMap<>();
        for (JsonNode node : nodes) {
            if (!node.has("validUntil") || !node.get("validUntil").isNull()) {
                throw new InvalidStatusException("productItems.validUntil は null でなければなりません");
            }
            ProductItem item = new ProductItem(
                    text(node, "sourceProductId"), text(node, "websiteItemId"), text(node, "slug"),
                    text(node, "nameJa"), text(node, "category"),
                    // wire v1.1 で官网が返し始めるキー。旧応答には無いので nullable。
                    // ⚠️ 未知の値でも例外にしない — ここで整包を落とすと「官网が第5の
                    // モードを足した日」に全商品が RETRYING になる。未知値は原文のまま
                    // 保持し、逐品投影がその商品だけを MISMATCH にする（隔離の哲学は
                    // 解析層まで貫く）。
                    nullableText(node, "displayMode"), decimal(node, "priceLow"),
                    decimal(node, "priceHigh"), text(node, "unit"), text(node, "effectiveDate"),
                    nullableText(node, "validUntil"), bool(node, "active"),
                    bool(node, "orderRequestedActive"), ProductReasonCode.from(text(node, "reasonCode")),
                    nullableText(node, "image"), nullableText(node, "imageSource"),
                    nullableText(node, "imageCredit"), ImageStatus.from(text(node, "imageStatus")),
                    integer(node, "sortOrder"), text(node, "adminUrl"));
            if (bySourceId.put(item.sourceProductId(), item) != null) {
                throw new InvalidStatusException("productItems に重複 sourceProductId があります");
            }
        }
        return List.copyOf(bySourceId.values().stream()
                .sorted(java.util.Comparator.comparing(ProductItem::sourceProductId)).toList());
    }

    private static String text(JsonNode node, String field) {
        String value = nullableText(node, field);
        if (value == null || value.isBlank()) throw new InvalidStatusException(field + " が空です");
        return value;
    }

    private static String nullableText(JsonNode node, String field) {
        JsonNode value = node.get(field);
        return value == null || value.isNull() ? null : value.asText(null);
    }

    private static boolean bool(JsonNode node, String field) {
        JsonNode value = node.get(field);
        if (value == null || !value.isBoolean()) throw new InvalidStatusException(field + " が boolean ではありません");
        return value.asBoolean();
    }

    private static int integer(JsonNode node, String field) {
        JsonNode value = node.get(field);
        if (value == null || !value.isIntegralNumber()) throw new InvalidStatusException(field + " が整数ではありません");
        return value.asInt();
    }

    private static BigDecimal decimal(JsonNode node, String field) {
        JsonNode value = node.get(field);
        if (value == null || value.isNull()) return null;
        if (!value.isNumber()) throw new InvalidStatusException(field + " が数値ではありません");
        return value.decimalValue();
    }

    public enum ReasonCode {
        ACTIVE, REQUESTED_INACTIVE, MISSING_SOURCE, INACTIVE_SOURCE, DUPLICATE_SOURCE;

        static ReasonCode from(String value) {
            try {
                return valueOf(value.toUpperCase(Locale.ROOT));
            } catch (IllegalArgumentException e) {
                throw new InvalidStatusException("未知の官网 reasonCode です");
            }
        }
    }

    public enum ImageStatus {
        READY, MISSING;

        static ImageStatus from(String value) {
            try {
                return valueOf(value.toUpperCase(Locale.ROOT));
            } catch (IllegalArgumentException e) {
                throw new InvalidStatusException("未知の imageStatus です");
            }
        }
    }

    public enum ProductReasonCode {
        ACTIVE, REQUESTED_INACTIVE, INACTIVE_SOURCE, INVALID_PRICE;

        static ProductReasonCode from(String value) {
            try {
                return valueOf(value.toUpperCase(Locale.ROOT));
            } catch (IllegalArgumentException e) {
                throw new InvalidStatusException("未知の productItems reasonCode です");
            }
        }
    }

    public record Status(String generatedAt, List<Item> items, List<ProductItem> productItems) {
        public Status(String generatedAt, List<Item> items) {
            this(generatedAt, items, List.of());
        }

        public Item byPublicItemId(String id) {
            return items.stream().filter(item -> item.orderPublicItemId().equals(id)).findFirst()
                    .orElseThrow();
        }

        public ProductItem bySourceProductId(String sourceProductId) {
            return productItems.stream()
                    .filter(item -> item.sourceProductId().equals(sourceProductId))
                    .findFirst().orElseThrow();
        }
    }

    public record Item(String orderPublicItemId, String websiteItemId, String slug, String nameJa,
                       String nameEn, String category, String displayMode, BigDecimal priceLow,
                       BigDecimal priceHigh, String unit, String effectiveDate, String validUntil,
                       boolean active, boolean orderRequestedActive, ReasonCode reasonCode,
                       String image, String imageSource, String imageCredit, ImageStatus imageStatus,
                       int sourceCount, int activeSourceCount, List<Source> sources, int sortOrder,
                       String adminUrl) {
    }

    public record Source(String id, String name, boolean active) {
    }

    public record ProductItem(String sourceProductId, String websiteItemId, String slug, String nameJa,
                              String category, String displayMode, BigDecimal priceLow,
                              BigDecimal priceHigh, String unit,
                              String effectiveDate, String validUntil, boolean active,
                              boolean orderRequestedActive, ProductReasonCode reasonCode,
                              String image, String imageSource, String imageCredit,
                              ImageStatus imageStatus, int sortOrder, String adminUrl) {
        /** 欠損（旧官网応答）は reference と同義。比較・保存はこちらを読む。 */
        public String displayModeOrDefault() {
            return displayMode == null || displayMode.isBlank() ? "reference" : displayMode;
        }
    }

    public static final class InvalidStatusException extends RuntimeException {
        public InvalidStatusException(String message) { super(message); }
        public InvalidStatusException(String message, Throwable cause) { super(message, cause); }
    }
}
