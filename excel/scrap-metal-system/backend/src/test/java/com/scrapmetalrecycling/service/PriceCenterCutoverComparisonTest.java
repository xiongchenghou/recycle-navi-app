package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("商品级官网公开首次切换核对")
class PriceCenterCutoverComparisonTest {
    @Test
    @DisplayName("旧18项与新公开商品完全一致时才可进入发布审批")
    void exactLegacyRosterIsReadyForReleaseApproval() {
        PriceCenterMappingService.MappingSnapshot mapping = validLegacyMapping();

        PriceCenterService.CutoverComparison comparison =
                PriceCenterService.compareCutover(mapping, productItems(true, false));

        assertThat(comparison.mappingReady()).isTrue();
        assertThat(comparison.readyForApproval()).isTrue();
        assertThat(comparison.legacyCount()).isEqualTo(18);
        assertThat(comparison.newPublicCount()).isEqualTo(18);
        assertThat(comparison.matchedCount()).isEqualTo(18);
        assertThat(comparison.addedCount()).isZero();
        assertThat(comparison.removedCount()).isZero();
        assertThat(comparison.invalidCount()).isZero();
        assertThat(comparison.rows()).extracting(PriceCenterService.CutoverRow::result)
                .containsOnly(PriceCenterService.CutoverResult.MATCHED);
    }

    @Test
    @DisplayName("任一旧商品被移除或新商品被加入时明确阻止发布并逐项列出差异")
    void addedAndRemovedProductsBlockReleaseApproval() {
        PriceCenterMappingService.MappingSnapshot mapping = validLegacyMapping();

        PriceCenterService.CutoverComparison comparison =
                PriceCenterService.compareCutover(mapping, productItems(false, true));

        assertThat(comparison.readyForApproval()).isFalse();
        assertThat(comparison.newPublicCount()).isEqualTo(18);
        assertThat(comparison.matchedCount()).isEqualTo(17);
        assertThat(comparison.addedCount()).isEqualTo(1);
        assertThat(comparison.removedCount()).isEqualTo(1);
        assertThat(comparison.rows()).anySatisfy(row -> {
            assertThat(row.canonicalCode()).isEqualTo("prod-00001");
            assertThat(row.result()).isEqualTo(PriceCenterService.CutoverResult.REMOVED);
        }).anySatisfy(row -> {
            assertThat(row.canonicalCode()).isEqualTo("prod-00019");
            assertThat(row.result()).isEqualTo(PriceCenterService.CutoverResult.ADDED);
        });
    }

    @Test
    @DisplayName("旧18项映射自身不完整时即使新系统选中18项也禁止发布")
    void invalidLegacyMappingBlocksReleaseApproval() {
        List<PriceCenterMappingService.MappingRow> rows = legacyRows();
        PriceCenterMappingService.MappingRow first = rows.get(0);
        rows.set(0, new PriceCenterMappingService.MappingRow(first.mappingVersion(), first.publicItemId(),
                first.selectionRule(), first.productId(), false, first.canonicalCode(), first.productName(),
                first.productUnit(), first.websitePublicActive(), first.unitPrice()));
        PriceCenterMappingService.MappingSnapshot mapping =
                PriceCenterMappingService.validate("confirmed-v9", rows);

        PriceCenterService.CutoverComparison comparison =
                PriceCenterService.compareCutover(mapping, productItems(true, false));

        assertThat(comparison.readyForApproval()).isFalse();
        assertThat(comparison.invalidCount()).isEqualTo(1);
        assertThat(comparison.rows()).anySatisfy(row -> {
            assertThat(row.canonicalCode()).isEqualTo("prod-00001");
            assertThat(row.result()).isEqualTo(PriceCenterService.CutoverResult.INVALID);
            assertThat(row.mappingReason())
                    .isEqualTo(PriceCenterMappingService.MappingReason.MAPPING_PRODUCT_INACTIVE);
        });
    }

    private static PriceCenterMappingService.MappingSnapshot validLegacyMapping() {
        return PriceCenterMappingService.validate("confirmed-v9", legacyRows());
    }

    private static List<PriceCenterMappingService.MappingRow> legacyRows() {
        List<PriceCenterMappingService.MappingRow> rows = new ArrayList<>();
        long productId = 1;
        for (PriceCenterCatalog.Item item : PriceCenterCatalog.items()) {
            rows.add(new PriceCenterMappingService.MappingRow("confirmed-v9", item.publicItemId(),
                    "SINGLE", productId, true, "prod-%05d".formatted(productId),
                    "商品" + productId, "kg", true, BigDecimal.valueOf(100)));
            productId++;
        }
        return rows;
    }

    private static List<PriceCenterService.ProductItemView> productItems(
            boolean firstProductPublic, boolean addNineteenthProduct) {
        List<PriceCenterService.ProductItemView> items = new ArrayList<>();
        for (int i = 1; i <= 19; i++) {
            boolean websitePublic = i <= 18 && (i != 1 || firstProductPublic)
                    || i == 19 && addNineteenthProduct;
            items.add(new PriceCenterService.ProductItemView(i, "prod-%05d".formatted(i), "商品" + i,
                    BigDecimal.valueOf(100), "kg", "金属", true, 1,
                    websitePublic, null, null, i * 10, null, null, null,
                    null, null, null, null, null, null, null));
        }
        return items;
    }
}
