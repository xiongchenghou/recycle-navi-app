package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("PriceCenterMappingService: 最新 CONFIRMED の固定 18 項を厳格検証")
class PriceCenterMappingServiceTest {

    private List<PriceCenterMappingService.MappingRow> validRows() {
        List<PriceCenterMappingService.MappingRow> rows = new ArrayList<>();
        long productId = 100;
        for (PriceCenterCatalog.Item item : PriceCenterCatalog.items()) {
            long currentProductId = productId++;
            rows.add(new PriceCenterMappingService.MappingRow(
                    "confirmed-v7", item.publicItemId(), "SINGLE", currentProductId, true,
                    "prod-%05d".formatted(currentProductId), "商品" + currentProductId, "kg",
                    true, java.math.BigDecimal.valueOf(100)));
        }
        return rows;
    }

    @Test
    @DisplayName("18/18・SINGLE・非空・active・商品全局唯一だけが READY")
    void acceptsExactlyEighteenUniqueSingleActiveProducts() {
        PriceCenterMappingService.MappingSnapshot result =
                PriceCenterMappingService.validate("confirmed-v7", validRows());

        assertThat(result.ready()).isTrue();
        assertThat(result.items()).hasSize(18);
        assertThat(result.items()).allMatch(i -> i.reasonCode()
                == PriceCenterMappingService.MappingReason.READY);
    }

    @Test
    @DisplayName("欠失は固定項目を消さず MAPPING_MISSING")
    void missingItemIsRejectedWithoutShrinkingTheCatalog() {
        List<PriceCenterMappingService.MappingRow> rows = validRows();
        String missingId = rows.remove(3).publicItemId();

        PriceCenterMappingService.MappingSnapshot result =
                PriceCenterMappingService.validate("confirmed-v7", rows);

        assertThat(result.ready()).isFalse();
        assertThat(result.items()).hasSize(18);
        assertThat(result.byPublicItemId(missingId).reasonCode())
                .isEqualTo(PriceCenterMappingService.MappingReason.MAPPING_MISSING);
        assertThat(result.controls()).hasSize(18)
                .allMatch(control -> !control.active());
    }

    @Test
    @DisplayName("同じ公開項目の複数行は、名前で選ばず MAPPING_MULTIPLE")
    void multipleRowsForOneItemAreRejected() {
        List<PriceCenterMappingService.MappingRow> rows = validRows();
        PriceCenterMappingService.MappingRow first = rows.get(0);
        rows.add(new PriceCenterMappingService.MappingRow(
                first.mappingVersion(), first.publicItemId(), "SINGLE", 999L, true,
                "prod-00999", "別商品", "kg", true, java.math.BigDecimal.valueOf(999)));

        PriceCenterMappingService.MappingSnapshot result =
                PriceCenterMappingService.validate("confirmed-v7", rows);

        assertThat(result.byPublicItemId(first.publicItemId()).reasonCode())
                .isEqualTo(PriceCenterMappingService.MappingReason.MAPPING_MULTIPLE);
    }

    @Test
    @DisplayName("SINGLE 以外、NULL 商品、停用商品をそれぞれ安定コードで拒否")
    void rejectsWrongRuleMissingProductAndInactiveProduct() {
        List<PriceCenterMappingService.MappingRow> rows = validRows();
        PriceCenterMappingService.MappingRow a = rows.get(0);
        PriceCenterMappingService.MappingRow b = rows.get(1);
        PriceCenterMappingService.MappingRow c = rows.get(2);
        rows.set(0, new PriceCenterMappingService.MappingRow(a.mappingVersion(), a.publicItemId(),
                "GROUP_MAX", a.productId(), true, a.canonicalCode(), a.productName(), a.productUnit(),
                true, a.unitPrice()));
        rows.set(1, new PriceCenterMappingService.MappingRow(b.mappingVersion(), b.publicItemId(),
                "SINGLE", null, null, null, null, null, null, null));
        rows.set(2, new PriceCenterMappingService.MappingRow(c.mappingVersion(), c.publicItemId(),
                "SINGLE", c.productId(), false, c.canonicalCode(), c.productName(), c.productUnit(),
                true, c.unitPrice()));

        PriceCenterMappingService.MappingSnapshot result =
                PriceCenterMappingService.validate("confirmed-v7", rows);

        assertThat(result.byPublicItemId(a.publicItemId()).reasonCode())
                .isEqualTo(PriceCenterMappingService.MappingReason.MAPPING_NOT_SINGLE);
        assertThat(result.byPublicItemId(b.publicItemId()).reasonCode())
                .isEqualTo(PriceCenterMappingService.MappingReason.MAPPING_PRODUCT_MISSING);
        assertThat(result.byPublicItemId(c.publicItemId()).reasonCode())
                .isEqualTo(PriceCenterMappingService.MappingReason.MAPPING_PRODUCT_INACTIVE);
    }

    @Test
    @DisplayName("18 項を跨ぐ同一 product は両側とも MAPPING_PRODUCT_DUPLICATE")
    void rejectsGloballyDuplicatedProduct() {
        List<PriceCenterMappingService.MappingRow> rows = validRows();
        PriceCenterMappingService.MappingRow first = rows.get(0);
        PriceCenterMappingService.MappingRow second = rows.get(1);
        rows.set(1, new PriceCenterMappingService.MappingRow(second.mappingVersion(), second.publicItemId(),
                "SINGLE", first.productId(), true, first.canonicalCode(), first.productName(),
                first.productUnit(), true, first.unitPrice()));

        PriceCenterMappingService.MappingSnapshot result =
                PriceCenterMappingService.validate("confirmed-v7", rows);

        assertThat(result.byPublicItemId(first.publicItemId()).reasonCode())
                .isEqualTo(PriceCenterMappingService.MappingReason.MAPPING_PRODUCT_DUPLICATE);
        assertThat(result.byPublicItemId(second.publicItemId()).reasonCode())
                .isEqualTo(PriceCenterMappingService.MappingReason.MAPPING_PRODUCT_DUPLICATE);
        assertThat(result.controls()).allMatch(control -> !control.active());
    }

    @Test
    @DisplayName("内部商品の wire unit が固定公開項目と違うと全局 fail closed")
    void itemUnitCannotBeMappedToKilogramPublicItem() {
        List<PriceCenterMappingService.MappingRow> rows = validRows();
        PriceCenterMappingService.MappingRow first = rows.get(0);
        rows.set(0, new PriceCenterMappingService.MappingRow(first.mappingVersion(), first.publicItemId(),
                first.selectionRule(), first.productId(), first.productActive(), first.canonicalCode(),
                first.productName(), "本", first.websitePublicActive(), first.unitPrice()));

        PriceCenterMappingService.MappingSnapshot result =
                PriceCenterMappingService.validate("confirmed-v7", rows);

        assertThat(result.ready()).isFalse();
        assertThat(result.byPublicItemId(first.publicItemId()).reasonCode())
                .isEqualTo(PriceCenterMappingService.MappingReason.MAPPING_UNIT_MISMATCH);
        assertThat(result.controls()).hasSize(18).allMatch(control -> !control.active());
    }
}
