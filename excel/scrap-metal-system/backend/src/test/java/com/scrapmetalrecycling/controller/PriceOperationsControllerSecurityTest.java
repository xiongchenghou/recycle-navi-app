package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 商品管理画面は ADMIN / OPERATOR の日常業務。注解なしの暗黙開放ではなく、
 * 現在の二役だけを明記し、将来別ロールが増えたときに価格APIへ自動で入れないようにする。
 */
@DisplayName("商品分類・市場価格・競合価格APIの明示ロール契約")
class PriceOperationsControllerSecurityTest {

    @Test
    @DisplayName("三つのControllerはADMINとOPERATORだけを明示する")
    void dailyPriceControllersAllowExactlyCurrentOperationalRoles() {
        for (Class<?> controller : Set.of(
                ProductCategoryController.class,
                MarketPriceController.class,
                CompetitorPriceController.class)) {
            RequireRole rule = controller.getAnnotation(RequireRole.class);
            assertThat(rule)
                    .as(controller.getSimpleName() + " にロール契約があること")
                    .isNotNull();
            assertThat(rule.value())
                    .as(controller.getSimpleName() + " は現行二役だけ")
                    .containsExactlyInAnyOrder("ADMIN", "OPERATOR");
        }
    }
}
