package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.util.CatalogContractBundle;

import java.io.IOException;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/** 官网冻结合同中的固定 18 项。只描述公开身份，不推测任何内部商品映射。 */
public final class PriceCenterCatalog {
    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final List<Item> ITEMS = loadItems();
    private static final Set<String> IDS = ITEMS.stream()
            .map(Item::publicItemId).collect(java.util.stream.Collectors.toUnmodifiableSet());

    private PriceCenterCatalog() {
    }

    public static List<Item> items() {
        return ITEMS;
    }

    public static Set<String> publicItemIds() {
        return IDS;
    }

    private static List<Item> loadItems() {
        try {
            JsonNode root = MAPPER.readTree(CatalogContractBundle.load().file("catalog-items.json"));
            JsonNode nodes = root.path("items");
            if (!nodes.isArray() || nodes.size() != 18) {
                throw new IllegalStateException("官网公開項目合同は固定 18 項でなければなりません");
            }
            List<Item> result = new ArrayList<>(18);
            Set<String> ids = new LinkedHashSet<>();
            for (JsonNode node : nodes) {
                Item item = new Item(
                        required(node, "publicItemId"), required(node, "slug"),
                        required(node, "nameJa"), required(node, "displayMode"),
                        required(node, "unit"), node.path("featured").asBoolean(),
                        node.path("active").asBoolean(), node.path("sortOrder").asInt());
                if (!ids.add(item.publicItemId())) {
                    throw new IllegalStateException("官网公開項目合同に重複 ID があります");
                }
                result.add(item);
            }
            return List.copyOf(result);
        } catch (IOException e) {
            throw new IllegalStateException("官网公開項目合同を読めません", e);
        }
    }

    private static String required(JsonNode node, String field) {
        String value = node.path(field).asText(null);
        if (value == null || value.isBlank()) {
            throw new IllegalStateException("官网公開項目合同の " + field + " が空です");
        }
        return value;
    }

    public record Item(String publicItemId, String slug, String nameJa, String displayMode,
                       String unit, boolean featured, boolean contractActive, int sortOrder) {
    }
}
