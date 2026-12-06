package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.time.LocalDateTime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@DisplayName("PayLaterRule: 後日払いの約定日と紙の印（大王 2026-09-27）")
class PayLaterRuleTest {

    private static final LocalDate SLIP = LocalDate.of(2026, 9, 27);

    @Test
    @DisplayName("約定日: 空は翌日・当日と 30 日後は可・前日と 31 日後は不可・書式違いは不可")
    void dueDate() {
        assertThat(PayLaterRule.resolveDueDate(SLIP, null)).isEqualTo(LocalDate.of(2026, 9, 28));
        assertThat(PayLaterRule.resolveDueDate(SLIP, " ")).isEqualTo(LocalDate.of(2026, 9, 28));
        assertThat(PayLaterRule.resolveDueDate(SLIP, "2026-09-27")).isEqualTo(SLIP);
        assertThat(PayLaterRule.resolveDueDate(SLIP, "2026-10-27")).isEqualTo(LocalDate.of(2026, 10, 27));
        assertThatThrownBy(() -> PayLaterRule.resolveDueDate(SLIP, "2026-09-26")).hasMessageContaining("より前");
        assertThatThrownBy(() -> PayLaterRule.resolveDueDate(SLIP, "2026-10-28")).hasMessageContaining("30 日");
        assertThatThrownBy(() -> PayLaterRule.resolveDueDate(SLIP, "9/28")).hasMessageContaining("yyyy-MM-dd");
    }

    @Test
    @DisplayName("紙の印: 未払は予定日と曜日・払った後は支払済 M/D・どちらも無ければ null")
    void paperMark() {
        assertThat(PayLaterRule.paperMark(LocalDate.of(2026, 9, 28), null)).isEqualTo("未払 お支払予定日 9/28（月）");
        assertThat(PayLaterRule.paperMark(LocalDate.of(2026, 9, 28), LocalDateTime.of(2026, 9, 29, 14, 5)))
                .isEqualTo("支払済 9/29");
        assertThat(PayLaterRule.paperMark(null, null)).isNull();
    }
}
