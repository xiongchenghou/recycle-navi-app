package com.scrapmetalrecycling.service;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

/** 最新 CONFIRMED mapping を名前推測なしで固定 18 項へ検証する。 */
@Service
public class PriceCenterMappingService {
    private final JdbcTemplate jdbc;

    public PriceCenterMappingService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Transactional(readOnly = true)
    public MappingSnapshot loadLatestConfirmed() {
        List<VersionRow> versions = jdbc.query(
                "SELECT id, mapping_version FROM public_price_mapping_versions "
                        + "WHERE status = 'CONFIRMED' "
                        + "ORDER BY confirmed_at DESC NULLS LAST, id DESC LIMIT 1",
                (rs, rowNum) -> new VersionRow(rs.getLong("id"), rs.getString("mapping_version")));
        if (versions.isEmpty()) {
            return validate(null, List.of());
        }
        VersionRow version = versions.get(0);
        List<MappingRow> rows = jdbc.query(
                "SELECT m.mapping_version_id::text AS mapping_version, "
                        + "m.public_item_id::text AS public_item_id, m.selection_rule, m.product_id, "
                        + "p.is_active AS product_active, p.canonical_code, p.name AS product_name, "
                        + "p.unit AS product_unit, p.website_public_active, p.unit_price "
                        + "FROM public_price_mappings m LEFT JOIN products p ON p.id = m.product_id "
                        + "WHERE m.mapping_version_id = ? ORDER BY m.public_item_id, m.product_id NULLS FIRST",
                (rs, rowNum) -> new MappingRow(
                        version.mappingVersion(), rs.getString("public_item_id"),
                        rs.getString("selection_rule"), rs.getObject("product_id", Long.class),
                        rs.getObject("product_active", Boolean.class), rs.getString("canonical_code"),
                        rs.getString("product_name"), rs.getString("product_unit"),
                        rs.getObject("website_public_active", Boolean.class),
                        rs.getBigDecimal("unit_price")), version.id());
        return validate(version.mappingVersion(), rows);
    }

    static MappingSnapshot validate(String mappingVersion, List<MappingRow> sourceRows) {
        Map<String, List<MappingRow>> grouped = sourceRows.stream()
                .filter(row -> PriceCenterCatalog.publicItemIds().contains(row.publicItemId()))
                .collect(Collectors.groupingBy(MappingRow::publicItemId, LinkedHashMap::new, Collectors.toList()));
        List<MappingItem> items = new ArrayList<>(18);
        for (PriceCenterCatalog.Item contract : PriceCenterCatalog.items()) {
            List<MappingRow> rows = grouped.getOrDefault(contract.publicItemId(), List.of());
            MappingReason reason;
            MappingRow selected = null;
            if (mappingVersion == null) {
                reason = MappingReason.MAPPING_VERSION_MISSING;
            } else if (rows.isEmpty()) {
                reason = MappingReason.MAPPING_MISSING;
            } else if (rows.size() != 1) {
                reason = MappingReason.MAPPING_MULTIPLE;
            } else {
                selected = rows.get(0);
                if (!"SINGLE".equals(selected.selectionRule())) {
                    reason = MappingReason.MAPPING_NOT_SINGLE;
                } else if (selected.productId() == null) {
                    reason = MappingReason.MAPPING_PRODUCT_MISSING;
                } else if (!Boolean.TRUE.equals(selected.productActive())) {
                    reason = MappingReason.MAPPING_PRODUCT_INACTIVE;
                } else if (selected.canonicalCode() == null || selected.canonicalCode().isBlank()) {
                    reason = MappingReason.MAPPING_PRODUCT_IDENTITY_MISSING;
                } else {
                    try {
                        String wireUnit = ProductFeedWireBuilder.unitFor(
                                selected.productUnit(), selected.productId());
                        reason = contract.unit().equals(wireUnit)
                                ? MappingReason.READY : MappingReason.MAPPING_UNIT_MISMATCH;
                    } catch (ProductFeedWireBuilder.UnknownUnitException e) {
                        reason = MappingReason.MAPPING_UNIT_UNKNOWN;
                    }
                }
            }
            items.add(MappingItem.of(contract, selected, reason));
        }

        Map<Long, Long> productCounts = items.stream()
                .filter(item -> item.reasonCode() == MappingReason.READY && item.productId() != null)
                .collect(Collectors.groupingBy(MappingItem::productId, Collectors.counting()));
        items = items.stream().map(item -> item.reasonCode() == MappingReason.READY
                        && productCounts.getOrDefault(item.productId(), 0L) > 1
                        ? item.withReason(MappingReason.MAPPING_PRODUCT_DUPLICATE) : item)
                .toList();
        boolean hasUnexpected = sourceRows.stream()
                .anyMatch(row -> !PriceCenterCatalog.publicItemIds().contains(row.publicItemId()));
        MappingReason globalReason;
        if (mappingVersion == null) {
            globalReason = MappingReason.MAPPING_VERSION_MISSING;
        } else if (hasUnexpected) {
            globalReason = MappingReason.MAPPING_UNEXPECTED_ITEM;
        } else {
            globalReason = items.stream()
                    .map(MappingItem::reasonCode)
                    .filter(reason -> reason != MappingReason.READY)
                    .findFirst().orElse(MappingReason.READY);
        }
        boolean ready = globalReason == MappingReason.READY && sourceRows.size() == 18;
        return new MappingSnapshot(mappingVersion, ready, globalReason, items, List.copyOf(sourceRows));
    }

    public enum MappingReason {
        READY,
        MAPPING_VERSION_MISSING,
        MAPPING_MISSING,
        MAPPING_MULTIPLE,
        MAPPING_NOT_SINGLE,
        MAPPING_PRODUCT_MISSING,
        MAPPING_PRODUCT_INACTIVE,
        MAPPING_PRODUCT_IDENTITY_MISSING,
        MAPPING_PRODUCT_DUPLICATE,
        MAPPING_UNIT_UNKNOWN,
        MAPPING_UNIT_MISMATCH,
        MAPPING_UNEXPECTED_ITEM
    }

    private record VersionRow(long id, String mappingVersion) { }

    public record MappingRow(String mappingVersion, String publicItemId, String selectionRule,
                             Long productId, Boolean productActive, String canonicalCode,
                             String productName, String productUnit, Boolean websitePublicActive,
                             BigDecimal unitPrice) {
        public MappingRow(String mappingVersion, String publicItemId, String selectionRule,
                          Long productId, Boolean productActive, String canonicalCode,
                          String productName, Boolean websitePublicActive, BigDecimal unitPrice) {
            this(mappingVersion, publicItemId, selectionRule, productId, productActive, canonicalCode,
                    productName, "kg", websitePublicActive, unitPrice);
        }
    }

    public record MappingItem(String publicItemId, String slug, String nameJa, String displayMode,
                              String unit, int sortOrder, Long productId, String canonicalCode,
                              String productName, String productUnit, Boolean productActive,
                              Boolean websitePublicActive,
                              BigDecimal unitPrice, MappingReason reasonCode) {
        static MappingItem of(PriceCenterCatalog.Item item, MappingRow row, MappingReason reason) {
            return new MappingItem(item.publicItemId(), item.slug(), item.nameJa(), item.displayMode(),
                    item.unit(), item.sortOrder(), row == null ? null : row.productId(),
                    row == null ? null : row.canonicalCode(), row == null ? null : row.productName(),
                    row == null ? null : row.productUnit(),
                    row == null ? null : row.productActive(),
                    row == null ? null : row.websitePublicActive(),
                    row == null ? null : row.unitPrice(), reason);
        }

        MappingItem withReason(MappingReason reason) {
            return new MappingItem(publicItemId, slug, nameJa, displayMode, unit, sortOrder,
                    productId, canonicalCode, productName, productUnit, productActive, websitePublicActive,
                    unitPrice, reason);
        }
    }

    public record MappingSnapshot(String mappingVersion, boolean ready, MappingReason globalReason,
                                  List<MappingItem> items,
                                  List<MappingRow> sourceRows) {
        public SyncKey syncKey() {
            return new SyncKey(mappingVersion, ready, globalReason, controls(), items.stream()
                    .map(item -> new SyncItemKey(item.publicItemId(), item.productId(),
                            item.canonicalCode(), item.productUnit(), item.websitePublicActive(),
                            item.unitPrice(), item.reasonCode()))
                    .toList());
        }

        public MappingItem byPublicItemId(String id) {
            return items.stream().filter(item -> item.publicItemId().equals(id)).findFirst()
                    .orElseThrow(() -> new IllegalArgumentException("固定 18 項に無い publicItemId"));
        }

        public List<MappingRow> rowsForProduct(long productId) {
            return sourceRows.stream()
                    .filter(row -> PriceCenterCatalog.publicItemIds().contains(row.publicItemId()))
                    .filter(row -> row.productId() != null && row.productId() == productId)
                    .toList();
        }

        public List<ProductFeedWireBuilder.PublicItemControl> controls() {
            if (!ready) {
                return items.stream().map(item -> new ProductFeedWireBuilder.PublicItemControl(
                        item.publicItemId(), false)).toList();
            }
            return items.stream().map(item -> new ProductFeedWireBuilder.PublicItemControl(
                    item.publicItemId(), item.reasonCode() == MappingReason.READY
                    && Boolean.TRUE.equals(item.websitePublicActive()))).toList();
        }
    }

    public record SyncKey(String mappingVersion, boolean ready, MappingReason globalReason,
                          List<ProductFeedWireBuilder.PublicItemControl> controls,
                          List<SyncItemKey> items) { }

    public record SyncItemKey(String publicItemId, Long productId, String canonicalCode,
                              String productUnit, Boolean websitePublicActive,
                              BigDecimal unitPrice, MappingReason reasonCode) { }
}
