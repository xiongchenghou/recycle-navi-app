package com.scrapmetalrecycling.mapper;

import com.scrapmetalrecycling.util.SlipTestScope;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.lang.reflect.Method;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 テストの伝票（{@code slips.is_test}・V123）は出納帳・税理士 CSV・統計に入れない（大王 2026-09-27 草稿 G Q1・BOARD #66 部分 2）。
 *
 * <p>新しい集計 SQL を足した人が条件を書き忘れても<b>ここが赤くなる</b>形にする:
 * 「下書きと作廃を除く集計（{@code NOT IN ('VOID','SAVED')}）」は全部、テストも除いていなければならない。
 * 逆に伝票の<b>一覧</b>（見る・刷る）はテストの伝票を隠してはいけない。</p>
 */
@DisplayName("テストの伝票を数えない条件（SlipTestScope）の守衛")
class TestSlipScopeGuardTest {

    private static final String MARKER = "NOT IN ('VOID','SAVED')";
    private static final Path MAPPER_DIR = Path.of("src/main/java/com/scrapmetalrecycling/mapper");

    /**
     * 例外: テストの除外を<b>SQL 文字列ではなく wrapper で動的に</b>足している集計。
     * {@code SlipSearchSummaryService} が {@code excludeTest} の既定を true にして
     * {@code SlipSearchConditions} が {@code SlipTestScope.NOT_TEST} を wrapper に積む
     * （取引履歴の画面は既定でテストを隠す・2026-10-10 v8 草稿の開関）。
     * 実際に除かれることは {@code SlipSearchSummaryIntegrationTest#absoluteValuesWithDefaultsThatLeaveTestSlipsOut}
     * が実 DB で固定している（既定を外すと赤くなる）。例外を足すときは<b>必ず</b>同じ強さの実 DB テストを添えること。
     */
    private static final Map<String, String> DYNAMIC_TEST_SCOPE = Map.of(
            "SlipMapper#summarizeHead", "SlipSearchSummaryService が excludeTest 既定 true で wrapper に NOT_TEST を積む");

    private static boolean excludesTests(String sql) {
        return sql.contains(SlipTestScope.NOT_TEST_S) || sql.contains(SlipTestScope.NOT_TEST);
    }

    /** mapper パッケージの全インタフェースの @Select / @Update 文（キー = 型#メソッド） */
    private static Map<String, String> annotatedSql() throws IOException, ClassNotFoundException {
        Map<String, String> out = new TreeMap<>();
        try (var files = Files.list(MAPPER_DIR)) {
            for (Path f : files.filter(p -> p.toString().endsWith(".java")).toList()) {
                String name = f.getFileName().toString().replace(".java", "");
                Class<?> type = Class.forName("com.scrapmetalrecycling.mapper." + name);
                if (!type.isInterface()) continue;
                for (Method m : type.getDeclaredMethods()) {
                    Select s = m.getAnnotation(Select.class);
                    Update u = m.getAnnotation(Update.class);
                    String sql = s != null ? String.join(" ", s.value()) : u != null ? String.join(" ", u.value()) : null;
                    if (sql != null) out.put(name + "#" + m.getName(), sql);
                }
            }
        }
        return out;
    }

    @Test
    @DisplayName("🔴 下書きと作廃を除く集計は、全部テストの伝票も除く（書き忘れた新しい集計はここで落ちる）")
    void everySettledAggregateExcludesTestSlips() throws Exception {
        List<String> checked = new ArrayList<>();
        List<String> missing = new ArrayList<>();
        annotatedSql().forEach((key, sql) -> {
            if (!sql.contains(MARKER)) return;
            checked.add(key);
            if (!excludesTests(sql) && !DYNAMIC_TEST_SCOPE.containsKey(key)) missing.add(key);
        });
        assertThat(checked).as("陽性対照: 走査が集計を実際に拾っている（0 件で緑になる空振りを防ぐ）").hasSizeGreaterThanOrEqualTo(15);
        assertThat(missing).as("SlipTestScope.NOT_TEST(_S) を足すこと").isEmpty();
    }

    @Test
    @DisplayName("🔴 出納帳・税理士 CSV・統計の、印の形が違う読み口もテストを除く")
    void namedLedgerTaxAndStatsQueriesExcludeTestSlips() throws Exception {
        Map<String, String> sql = annotatedSql();
        for (String key : List.of(
                // 出納帳（行は書くが読む側が外す）
                "CashLedgerEntryMapper#findByDate", "CashLedgerEntryMapper#sumByDate", "CashLedgerEntryMapper#sumByDateRange",
                "CashLedgerEntryMapper#sumCashByDate", "CashLedgerEntryMapper#sumCashByDateRange", "CashLedgerEntryMapper#findByDateRange",
                "PurchaseMatrixMapper#findMatrixRows", "PurchaseMatrixMapper#findPaymentBreakdown",
                "PurchaseMatrixMapper#findProductCategories", "PurchaseMatrixMapper#findSupplierSummary",
                "PurchaseMatrixMapper#findCellSlips",
                // 税理士 CSV
                "SlipMapper#findPurchaseInRangeForTaxReport", "SlipMapper#findSaleSlipsWithoutShipment",
                "SlipMapper#findFutureYearAnomalies", "ShipmentMapper#findInRangeForTaxReport",
                // 統計
                "SlipMapper#aggregateSaleAmount", "SlipMapper#aggregateStatusSummary", "SlipMapper#aggregateSaleCount",
                "SlipMapper#countPrintedUnrecordedPurchase", "DailyReportMapper#staleSaved")) {
            assertThat(sql).as("走査の対象に在ること: " + key).containsKey(key);
            assertThat(excludesTests(sql.get(key))).as(key + " がテストの伝票を除いていない").isTrue();
        }
        assertThat(excludesTests(CashLedgerEntryMapper.PURCHASE_ONLY)).as("出納帳の共有条件").isTrue();
        assertThat(excludesTests(SalesRecordMapper.SALE_PREDICATE)).as("販売実績の共有条件").isTrue();
    }

    @Test
    @DisplayName("🔴 逆向き: 伝票の一覧（見る・刷る）はテストの伝票を隠さない。台帳の取消・修復の読み口も")
    void listingsKeepTestSlips() throws Exception {
        Map<String, String> sql = annotatedSql();
        for (String key : List.of("SlipMapper#findTodaySlips", "SlipMapper#findByDateRange", "SlipMapper#searchSlips",
                "CashLedgerEntryMapper#existsBySlipId", "CashLedgerEntryMapper#findBySlipId")) {
            assertThat(sql).as("走査の対象に在ること: " + key).containsKey(key);
            assertThat(sql.get(key)).as(key + " にテストの条件を付けない").doesNotContain("is_test");
        }
    }
}
