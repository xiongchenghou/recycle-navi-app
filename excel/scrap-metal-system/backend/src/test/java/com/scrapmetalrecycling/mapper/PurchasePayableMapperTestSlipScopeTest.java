package com.scrapmetalrecycling.mapper;

import org.apache.ibatis.annotations.Select;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;

import static org.assertj.core.api.Assertions.assertThat;

/** 税理士預検の「未払の買掛」はテスト伝票を数えない（仕入記録は既にテストを外しているので、数が合わなくなる）。 */
class PurchasePayableMapperTestSlipScopeTest {

    @Test
    @DisplayName("🔴 findUnpaidInPeriod はテスト伝票を外す")
    void unpaidInPeriodExcludesTestSlips() throws Exception {
        Select select = PurchasePayableMapper.class
                .getMethod("findUnpaidInPeriod", LocalDateTime.class, LocalDateTime.class)
                .getAnnotation(Select.class);
        assertThat(String.join(" ", select.value())).contains("COALESCE(s.is_test, FALSE) = FALSE");
    }
}
