package com.scrapmetalrecycling.mapper;

import org.apache.ibatis.annotations.Select;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.util.Arrays;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 操作員の業務実績 SQL の口径ガード。
 *
 * <p>この画面の数字は「誰がどれだけ働いたか」として読まれる。口径が既存の集計とズレると、
 * 同じ人の実績が画面ごとに違う値になる。既存の
 * {@code SlipMapper.aggregateCustomerContribution} と同じく
 * <b>VOID（作廃）と SAVED（下書き）を除く</b>ことを固定する。</p>
 */
@DisplayName("操作員の業務実績 SQL: 口径ガード")
class OperatorStatsSqlScopeTest {

    /** 既存集計と共通の除外句。ここを変えるときは全集計を同時に変えること */
    private static final String EXCLUDE_VOID_AND_DRAFT = "COALESCE(status,'SAVED') NOT IN ('VOID','SAVED')";

    private String sqlOf(String methodName) {
        Method method = Arrays.stream(OperatorStatsMapper.class.getDeclaredMethods())
                .filter(m -> m.getName().equals(methodName))
                .findFirst()
                .orElseThrow(() -> new AssertionError("メソッドが見つかりません: " + methodName));
        return String.join(" ", method.getAnnotation(Select.class).value());
    }

    @Test
    @DisplayName("実績集計は作廃と下書きを除く — 既存の顧客貢献度集計と同じ口径")
    void aggregatesExcludeVoidAndDraft() {
        assertThat(sqlOf("aggregateByType")).contains(EXCLUDE_VOID_AND_DRAFT);
        assertThat(sqlOf("aggregateMonthly")).contains(EXCLUDE_VOID_AND_DRAFT);
    }

    @Test
    @DisplayName("実績は operator_name で束ねる — slips に operator_id 列は無い")
    void aggregatesJoinByName() {
        for (String m : new String[]{"aggregateByType", "aggregateMonthly"}) {
            assertThat(sqlOf(m)).as("%s", m).contains("operator_name = #{name}");
            // 旧い名前（V222〔仮番〕）も同じ人の実績として数える。副問い合わせの operator_id は旧名表の列
            assertThat(sqlOf(m)).as("%s が旧い名前の伝票を落としている", m)
                    .contains(OperatorStatsMapper.BY_OPERATOR);
            assertThat(sqlOf(m).replace(OperatorStatsMapper.BY_OPERATOR, ""))
                    .as("%s が存在しない operator_id を参照している", m)
                    .doesNotContain("operator_id");
        }
    }

    @Test
    @DisplayName("仕入と販売は混ぜず slip_type ごとに分ける — 買いと売りを足した金額は意味を持たない")
    void purchaseAndSaleAreSeparated() {
        assertThat(sqlOf("aggregateByType")).contains("GROUP BY COALESCE(slip_type,'PURCHASE')");
    }
}
