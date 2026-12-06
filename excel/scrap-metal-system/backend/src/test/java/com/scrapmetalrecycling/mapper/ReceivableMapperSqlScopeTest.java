package com.scrapmetalrecycling.mapper;

import org.apache.ibatis.annotations.Select;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.util.Arrays;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 売掛金ワークベンチ（買主別・督促）で使う生SQLの口径ガードテスト。
 * MapperSqlScopeTest と同じ流儀で @Select の SQL 文字列を検査する。
 */
@DisplayName("売掛金ワークベンチ SQL口径ガードテスト")
class ReceivableMapperSqlScopeTest {

    private String sqlOf(Class<?> mapper, String methodName) {
        Method method = Arrays.stream(mapper.getDeclaredMethods())
                .filter(m -> m.getName().equals(methodName))
                .findFirst()
                .orElseThrow(() -> new AssertionError("メソッドが見つかりません: " + methodName));
        Select select = method.getAnnotation(Select.class);
        assertThat(select).as("@Select on " + methodName).isNotNull();
        return String.join(" ", select.value());
    }

    @Test
    @DisplayName("期日超過サマリーは消込済みを引いた純額（partial_paid が全額計上される毛額退行の防止）")
    void overdueSummaryIsNetOfAllocations() {
        String sql = sqlOf(ShipmentMapper.class, "getOverdueSummary");
        assertThat(sql).contains("LEFT JOIN");
        assertThat(sql).contains("payment_allocations");
        assertThat(sql).contains("status IN ('awaiting_payment', 'partial_paid')");
        assertThat(sql).contains("payment_due_date < CURRENT_DATE");
    }

    @Test
    @DisplayName("最新督促は顧客につき1行（DISTINCT ON）・新しい順")
    void latestCollectionLogIsOnePerCustomer() {
        String sql = sqlOf(CollectionLogMapper.class, "findLatestPerCustomer");
        assertThat(sql).contains("DISTINCT ON (customer_id)");
        assertThat(sql).contains("action_date DESC");
    }

    @Test
    @DisplayName("未収一覧の母数 findAllUnpaid: 未収2状態のみ・期日の古い順 NULLS LAST（催促の優先順）")
    void findAllUnpaidScope() {
        String sql = sqlOf(ShipmentMapper.class, "findAllUnpaid");
        assertThat(sql).contains("status IN ('awaiting_payment', 'partial_paid')");
        assertThat(sql).contains("ORDER BY payment_due_date ASC NULLS LAST");
    }

    @Test
    @DisplayName("死コード findAllOverdue は復活させない（残すと次の実装者が毛額口径を踏む）")
    void findAllOverdueStaysDeleted() {
        assertThat(Arrays.stream(ShipmentMapper.class.getDeclaredMethods()).map(Method::getName))
                .doesNotContain("findAllOverdue");
    }

    /**
     * 未充当 KPI の母数。前端が {@code GET /payments}（LIMIT 500 切片）を合算していたのを
     * SQL の全量集計に置き換えた — 501 件目以降の未充当が黙って漏れる形だった。
     */
    @Test
    @DisplayName("未充当合計 sumUnallocated: VOIDED 除外・残額 = amount − 消込合計・残額 > 0 のみ・LIMIT なし")
    void unallocatedSummaryScope() {
        String sql = sqlOf(PaymentMapper.class, "sumUnallocated");
        assertThat(sql)
                .as("取消済みを数えると、消込を全逆向した入金が幻の未充当として立つ")
                .contains("<> 'VOIDED'");
        assertThat(sql)
                .as("消込ゼロの入金（全額未充当）を落とさないため LEFT JOIN であること")
                .contains("LEFT JOIN payment_allocations");
        assertThat(sql)
                .as("残額は amount から消込合計を引いて出す")
                .contains("p.amount - COALESCE(SUM(pa.allocated_amount), 0)");
        assertThat(sql)
                .as("使い切った入金は数えない")
                .contains("remaining > 0");
        assertThat(sql)
                .as("全量集計なので切片（LIMIT）を持たない — それが findInRange との違い")
                .doesNotContain("LIMIT");
    }
}
