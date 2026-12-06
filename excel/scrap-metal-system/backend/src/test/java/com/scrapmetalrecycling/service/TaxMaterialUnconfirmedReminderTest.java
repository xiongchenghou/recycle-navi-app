package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.controller.ProductController;
import com.scrapmetalrecycling.entity.Product;
import com.scrapmetalrecycling.mapper.ProductMapper;
import com.scrapmetalrecycling.util.TaxMaterialClassification;
import org.apache.ibatis.annotations.Select;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/** 裁定 207: 材質未確認の提醒の母集団と権限。新品・自動作成が入り、区分を選んだ品目は出ない。 */
class TaxMaterialUnconfirmedReminderTest {

    @Test
    @DisplayName("母集団は使える品目で区分が未分類のもの（1 度選べば出ない・停止品は数えない）")
    void populationIsActiveAndUnclassified() throws Exception {
        String sql = String.join(" ", ProductMapper.class.getMethod("findTaxMaterialUnconfirmed")
                .getAnnotation(Select.class).value());
        assertThat(sql).contains("is_active = true").contains("tax_material_classification = 'UNCLASSIFIED'");
    }

    @Test
    @DisplayName("自動作成の組み立ても新商品の未指定も既定は未分類なので提醒へ入る")
    void newAndAutoCreatedProductsStartUnconfirmed() {
        assertThat(Product.builder().autoCreated(true).build().getTaxMaterialClassification())
                .isEqualTo(TaxMaterialClassification.UNCLASSIFIED);
        assertThat(TaxMaterialClassification.normalize(null)).isEqualTo(TaxMaterialClassification.UNCLASSIFIED);
    }

    @Test
    @DisplayName("一覧は ADMIN だけが読める")
    void listIsAdminOnly() throws Exception {
        RequireRole role = ProductController.class.getMethod("getTaxMaterialUnconfirmed")
                .getAnnotation(RequireRole.class);
        assertThat(role).isNotNull();
        assertThat(role.value()).containsExactly("ADMIN");
    }
}
