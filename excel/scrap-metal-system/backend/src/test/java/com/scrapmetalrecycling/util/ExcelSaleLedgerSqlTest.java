package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThatThrownBy;

@DisplayName("売鉄記録 Excel の取込 SQL：sha256 の形")
class ExcelSaleLedgerSqlTest {

    private static final ExcelSaleLedgerRules.Result EMPTY = ExcelSaleLedgerRules.apply(List.of());

    @Test
    @DisplayName("16 進 64 桁でない sha256（短い・大文字・引用符入り・null）は SQL を作らない")
    void rejectsMalformedSha() {
        for (String bad : new String[]{"a".repeat(63), "A".repeat(64), "a".repeat(63) + "'", null}) {
            assertThatThrownBy(() -> ExcelSaleLedgerSql.render("売鉄.xlsm", bad, EMPTY, "claude-1.2"))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("sha256 は 16 進 64 桁");
        }
    }
}
