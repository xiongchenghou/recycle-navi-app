package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.Test;

import java.util.HashMap;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/** 受付の今日の車号（修法 7）: 老客探しと新規作成が同じ値を読む */
class CounterVisitPlateTest {
    private static Map<String, Object> visit(String column, String display) {
        var row = new HashMap<String, Object>();
        row.put("plate_no", column);
        row.put("display_json", display);
        return row;
    }

    @Test void theColumnWinsWhenPresent() {
        assertThat(CounterVisitPlate.of(visit(" 1357 ", "{\"plateNo\":\"247\"}"))).isEqualTo("1357");
    }

    @Test void anEmptyOrZeroColumnFallsBackToThePlateTypedLaterOnThePc() {
        assertThat(CounterVisitPlate.of(visit(null, "{\"plateNo\":\" 247 \"}"))).isEqualTo("247");
        assertThat(CounterVisitPlate.of(visit("", "{\"plateNo\":\"247\"}"))).isEqualTo("247");
        assertThat(CounterVisitPlate.of(visit("0", "{\"plateNo\":\"247\"}"))).isEqualTo("247");
    }

    @Test void noPlateAnywhereIsNull() {
        assertThat(CounterVisitPlate.of(visit(null, "{}"))).isNull();
        assertThat(CounterVisitPlate.of(visit("0", "{\"plateNo\":\"0\"}"))).isNull();
        assertThat(CounterVisitPlate.of(visit(null, null))).isNull();
        assertThat(CounterVisitPlate.of(visit(null, "not json"))).isNull();
    }

    @Test void theNewCustomerPathReadsTheSameRule() {
        var row = visit(null, "{\"plateNo\":\"247\"}");
        assertThat(CustomerDocumentResolutionService.newCustomerPlateNo(row, null)).isNull();
        assertThat(CustomerDocumentResolutionService.newCustomerPlateNo(row,
                new com.fasterxml.jackson.databind.ObjectMapper().createObjectNode().put("plateNo", "247"))).isEqualTo("247");
    }
}
