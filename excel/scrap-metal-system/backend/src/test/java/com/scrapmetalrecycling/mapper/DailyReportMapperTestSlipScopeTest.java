package com.scrapmetalrecycling.mapper;

import org.apache.ibatis.annotations.Select;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/** 営業日報の集計はテスト伝票を数えない（大王 09-27「テストの回の伝票は外す」）。伝票を読む @Select は全部 is_test で絞る。 */
@DisplayName("営業日報の SQL: 伝票を読むところは全部テスト伝票を外す")
class DailyReportMapperTestSlipScopeTest {

    private static final Pattern SLIPS_ALIAS = Pattern.compile("\\bslips\\s+([a-z]+)\\b");

    @Test
    @DisplayName("🔴 slips を読む別名ごとに COALESCE(別名.is_test, FALSE) = FALSE がある")
    void everySlipReadExcludesTestSlips() {
        List<String> checked = new ArrayList<>();
        for (Method m : DailyReportMapper.class.getDeclaredMethods()) {
            Select s = m.getAnnotation(Select.class);
            if (s == null) continue;
            String sql = String.join(" ", s.value());
            Matcher a = SLIPS_ALIAS.matcher(sql);
            while (a.find()) {
                String alias = a.group(1);
                assertThat(sql).as(m.getName() + " の slips " + alias)
                        .contains("COALESCE(" + alias + ".is_test, FALSE) = FALSE");
                checked.add(m.getName() + ":" + alias);
            }
        }
        // 母数: 伝票を読む集計が確かに見えている（空回りの緑にしない）
        assertThat(checked).hasSizeGreaterThanOrEqualTo(8)
                .contains("sideTotals:s", "customers:p", "purchasePayments:s");
    }
}
