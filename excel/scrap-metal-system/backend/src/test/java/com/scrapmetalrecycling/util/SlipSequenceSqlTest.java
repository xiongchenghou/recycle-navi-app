package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("SlipSequenceSql: 序号の範囲は 1 か所・別名つきの形と同じ")
class SlipSequenceSqlTest {

    @Test
    @DisplayName("別名 p の形は、別名なしの形の列名に p. を付けただけ（2 つがずれない）")
    void aliasedFormIsTheSameRange() {
        String derived = SlipSequenceSql.COUNTED
                .replace("COALESCE(status", "COALESCE(p.status")
                .replace("COALESCE(is_test", "COALESCE(p.is_test");
        assertThat(SlipSequenceSql.COUNTED_P).isEqualTo(derived);
    }

    @Test
    @DisplayName("作廃とテストを数えない・初回は退避した過去の取引が無い客だけ")
    void rangeAndFirstVisit() {
        assertThat(SlipSequenceSql.COUNTED).contains("!= 'VOID'").contains("is_test");
        assertThat(SlipSequenceSql.FIRST_VISIT)
                .contains("archived_transactions").contains("p.slip_no < slips.slip_no").contains(SlipSequenceSql.COUNTED_P);
    }
}
