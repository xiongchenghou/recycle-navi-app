package com.scrapmetalrecycling.mapper;

import org.apache.ibatis.annotations.Select;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.util.Arrays;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 税理士月次報告（F2）で追加した生SQLの口径ガードテスト。
 *
 * MapperSqlScopeTest と同じ流儀で、@Select のSQL文字列に
 * 必要なフィルター・順序が含まれることを検査する。
 */
@DisplayName("税理士月次報告 SQL口径ガードテスト")
class TaxReportMapperSqlScopeTest {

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
    @DisplayName("仕入記録ソース: PURCHASEのみ・半開区間・取引日→id昇順・VOIDはService層で分流（SQLでは除外しない）")
    void purchaseSourceScope() {
        String sql = sqlOf(SlipMapper.class, "findPurchaseInRangeForTaxReport");
        assertThat(sql).contains("COALESCE(slip_type,'PURCHASE') = 'PURCHASE'");
        assertThat(sql).contains("transaction_date >= #{dateFrom}");
        assertThat(sql).contains("transaction_date < #{dateTo}");
        assertThat(sql).contains("ORDER BY transaction_date, id");
        // VOIDを含めて返す設計（作廃仕入一覧・件数集計のため）— SQLでの除外は禁止
        assertThat(sql).doesNotContain("VOID");
    }

    @Test
    @DisplayName("売上記録ソース: 半開区間・出荷日→id昇順・voidedはService層で分流")
    void salesSourceScope() {
        String sql = sqlOf(ShipmentMapper.class, "findInRangeForTaxReport");
        assertThat(sql).contains("shipment_date >= #{dateFrom}");
        assertThat(sql).contains("shipment_date < #{dateTo}");
        assertThat(sql).contains("ORDER BY shipment_date, id");
        assertThat(sql).doesNotContain("voided");
    }

    /** 検査2の typo 判定境界: 対象月初+2ヶ月未満に作成された行のみ（created_at 不明は安全側で対象） */
    private static final String TYPO_CREATION_BOUND =
            "(created_at IS NULL OR created_at < make_date(#{year}, #{month}, 1) + INTERVAL '2 months')";

    @Test
    @DisplayName("異常年検出（伝票）: 同月・未来年のみ対象（過去年の正当な履歴は検出しない）・VOID除外・PURCHASEのみ・対象期間周辺に作成された行のみ")
    void slipAnomalyScope() {
        String sql = sqlOf(SlipMapper.class, "findFutureYearAnomalies");
        assertThat(sql).contains("EXTRACT(MONTH FROM transaction_date) = #{month}");
        assertThat(sql).contains("EXTRACT(YEAR FROM transaction_date) > #{year}");
        assertThat(sql).contains("COALESCE(status,'SAVED') != 'VOID'");
        assertThat(sql).contains("COALESCE(slip_type,'PURCHASE') = 'PURCHASE'");
        // 対象期間の締め後に作成された正当な翌年データは typo ではない
        // （これが無いと1年後に過去月の再生成が永久ブロックされる）
        assertThat(sql).contains(TYPO_CREATION_BOUND);
    }

    @Test
    @DisplayName("異常年検出（出荷）: 同月・未来年のみ対象・voided除外・対象期間周辺に作成された行のみ")
    void shipmentAnomalyScope() {
        String sql = sqlOf(ShipmentMapper.class, "findFutureYearAnomalies");
        assertThat(sql).contains("EXTRACT(MONTH FROM shipment_date) = #{month}");
        assertThat(sql).contains("EXTRACT(YEAR FROM shipment_date) > #{year}");
        assertThat(sql).contains("status != 'voided'");
        assertThat(sql).contains(TYPO_CREATION_BOUND);
    }

    @Test
    @DisplayName("明細一括取得: 伝票明細は slip_id,line_no 順 / 出荷明細は shipment_id,line_no 順（摘要の品目順が崩れない）")
    void itemBatchOrdering() {
        assertThat(sqlOf(SlipItemMapper.class, "findBySlipIds"))
                .contains("ORDER BY slip_id, line_no");
        assertThat(sqlOf(ShipmentItemMapper.class, "findByShipmentIds"))
                .contains("ORDER BY shipment_id, line_no");
    }

    @Test
    @DisplayName("日次締め範囲取得は日付昇順（継続性検査の前提）")
    void dailyCashCountRangeOrdering() {
        assertThat(sqlOf(DailyCashCountMapper.class, "findByDateRange"))
                .contains("ORDER BY count_date");
    }

    @Test
    @DisplayName("レポート検索: 最新版は version DESC LIMIT 1 / 履歴は月・版の降順")
    void reportLookupOrdering() {
        assertThat(sqlOf(MonthlyTaxReportMapper.class, "findLatestByYearMonth"))
                .contains("ORDER BY version DESC LIMIT 1");
        assertThat(sqlOf(MonthlyTaxReportMapper.class, "findHistory"))
                .contains("ORDER BY year_month DESC, version DESC")
                .contains("LIMIT #{limit}");
    }

    @Test
    @DisplayName("生成・確認・送信は同月advisory lockを共有し、最新版をFOR UPDATEで再確認する")
    void reportReviewConcurrencyLockScope() {
        assertThat(sqlOf(MonthlyTaxReportMapper.class, "lockYearMonth"))
                .contains("pg_advisory_xact_lock")
                .contains("hashtext(#{yearMonth})");
        assertThat(sqlOf(MonthlyTaxReportMapper.class, "findLatestByYearMonthForUpdate"))
                .contains("ORDER BY version DESC LIMIT 1 FOR UPDATE");
    }

    @Test
    @DisplayName("ファイルメタ一覧は content 本体を転送しない（関数計算のみ許可・SELECT * 禁止）")
    void metaListDoesNotTransferContentBody() {
        String sql = sqlOf(MonthlyTaxReportFileMapper.class, "findMetaByReportId");
        assertThat(sql).doesNotContain("SELECT *");
        // 裸の content 列は選択しない（length()/convert_from() の関数内のみ許可 —
        // サイズ・行数を SQL 側で計算して本体バイトを転送しないため）
        String stripped = sql.replace("length(content", "").replace("convert_from(content", "");
        assertThat(stripped).doesNotContain("content,");
        assertThat(stripped).doesNotContain(" content ");
        assertThat(sql).contains("byte_size").contains("row_count");
    }
}
