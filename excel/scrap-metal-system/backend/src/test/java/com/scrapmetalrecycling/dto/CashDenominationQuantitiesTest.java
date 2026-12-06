package com.scrapmetalrecycling.dto;

import com.scrapmetalrecycling.service.CashControlException;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@DisplayName("現金コマンド九金種 DTO")
class CashDenominationQuantitiesTest {

    @Test
    @DisplayName("九金種の明示 0 を保ち、金額を server 側で整数計算する")
    void computesExactAmountFromAllNineExplicitQuantities() {
        CashDenominationQuantities quantities = new CashDenominationQuantities(
                1, 1, 1, 1, 1, 1, 1, 1, 1);

        assertThat(quantities.validatedTotal()).isEqualTo(16_666L);
        assertThat(quantities.asOrderedMap()).containsExactly(
                org.assertj.core.data.MapEntry.entry(10_000, 1),
                org.assertj.core.data.MapEntry.entry(5_000, 1),
                org.assertj.core.data.MapEntry.entry(1_000, 1),
                org.assertj.core.data.MapEntry.entry(500, 1),
                org.assertj.core.data.MapEntry.entry(100, 1),
                org.assertj.core.data.MapEntry.entry(50, 1),
                org.assertj.core.data.MapEntry.entry(10, 1),
                org.assertj.core.data.MapEntry.entry(5, 1),
                org.assertj.core.data.MapEntry.entry(1, 1));
    }

    @Test
    @DisplayName("空白は 0 とみなさず 422 契約の検証例外にする")
    void rejectsMissingQuantity() {
        CashDenominationQuantities quantities = new CashDenominationQuantities(
                1, 0, 0, null, 0, 0, 0, 0, 0);

        assertThatThrownBy(quantities::validatedTotal)
                .isInstanceOf(CashControlException.class)
                .extracting(error -> ((CashControlException) error).code())
                .isEqualTo("CASH_DENOMINATIONS_INCOMPLETE");
    }

    @Test
    @DisplayName("負数と全 0 は現金動作として受理しない")
    void rejectsNegativeAndAllZeroQuantities() {
        assertThatThrownBy(() -> new CashDenominationQuantities(
                -1, 0, 0, 0, 0, 0, 0, 0, 0).validatedTotal())
                .isInstanceOf(CashControlException.class)
                .extracting(error -> ((CashControlException) error).code())
                .isEqualTo("CASH_DENOMINATION_QUANTITY_INVALID");

        assertThatThrownBy(() -> new CashDenominationQuantities(
                0, 0, 0, 0, 0, 0, 0, 0, 0).validatedTotal())
                .isInstanceOf(CashControlException.class)
                .extracting(error -> ((CashControlException) error).code())
                .isEqualTo("CASH_DENOMINATION_TOTAL_ZERO");
    }
}
