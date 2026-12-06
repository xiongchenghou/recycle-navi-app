package com.scrapmetalrecycling.mapper;

import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.util.Arrays;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 集計SQLの口径ガードテスト（Fix7）
 *
 * 仕入側の集計SQLに SALE(売鉄)伝票が混入しないよう、
 * @Select/@Update の SQL 文字列に PURCHASE フィルターが含まれることを検査する。
 * （NULL slip_type の旧データは COALESCE で PURCHASE として扱う）
 */
@DisplayName("集計SQL 統計口径ガードテスト")
class MapperSqlScopeTest {

    private static final String PURCHASE_FILTER = "COALESCE(slip_type,'PURCHASE') = 'PURCHASE'";
    private static final String PURCHASE_FILTER_ALIASED = "COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE'";

    private String sqlOf(Class<?> mapper, String methodName) {
        Method method = Arrays.stream(mapper.getDeclaredMethods())
                .filter(m -> m.getName().equals(methodName))
                .findFirst()
                .orElseThrow(() -> new AssertionError("メソッドが見つかりません: " + methodName));
        Select select = method.getAnnotation(Select.class);
        if (select != null) return String.join(" ", select.value());
        Update update = method.getAnnotation(Update.class);
        if (update != null) return String.join(" ", update.value());
        Insert insert = method.getAnnotation(Insert.class);
        if (insert != null) return String.join(" ", insert.value());
        throw new AssertionError("@Select/@Update/@Insert がありません: " + methodName);
    }

    @Test
    @DisplayName("SlipMapper: 仕入集計3種は PURCHASE のみ対象")
    void testSlipMapperPurchaseScope() {
        assertThat(sqlOf(SlipMapper.class, "aggregateSummary")).contains(PURCHASE_FILTER);
        assertThat(sqlOf(SlipMapper.class, "aggregateDailyTrend")).contains(PURCHASE_FILTER);
        // 取引先ランキングは customers を JOIN する（控え名でなく customer_id で束ねるため）
        assertThat(sqlOf(SlipMapper.class, "aggregateTopCustomers")).contains(PURCHASE_FILTER_ALIASED);
    }

    @Test
    @DisplayName("SlipMapper: 顧客貢献度集計は PURCHASE のみ・VOID・下書き除外")
    void testCustomerContributionScope() {
        String sql = sqlOf(SlipMapper.class, "aggregateCustomerContribution");
        assertThat(sql).contains(PURCHASE_FILTER_ALIASED);
        assertThat(sql).contains("COALESCE(s.status,'SAVED') NOT IN ('VOID','SAVED')");
    }

    /**
     * 取引先ランキング2種は<b>同じ束ね方</b>でなければならない。
     *
     * <p>控え名（slips.customer_name）で GROUP BY していた頃は、顧客の改名・名寄せのたびに
     * 同じ相手が 2 行に割れていた（2026-08-12 実測で 99 件）。customer_id で束ねるよう直したが、
     * <b>片方だけ直すとダッシュボードと統計レポートで同じ相手の順位が食い違う</b>。
     * 表示名をマスタの現在名にする点も揃える。</p>
     */
    @Test
    @DisplayName("取引先ランキング2種は customer_id で束ね、表示名はマスタの現在名")
    void testCustomerRankingGroupsByCustomerId() {
        for (String method : List.of("aggregateTopCustomers", "aggregateCustomerContribution")) {
            String sql = sqlOf(SlipMapper.class, method).replaceAll("\\s+", "");
            assertThat(sql)
                    .as(method + " が控え名で束ねている — 改名・名寄せのたびに同じ相手が2行に割れる")
                    .contains("GROUPBYs.customer_id,COALESCE(c.name,s.customer_name)");
            assertThat(sql)
                    .as(method + " が表示名にマスタの現在名を使っていない")
                    .contains("COALESCE(c.name,s.customer_name)ascustomer_name");
            assertThat(sql)
                    .as(method + " が customers を LEFT JOIN していない — "
                            + "INNER にすると顧客リンクの無い伝票(実測1,213行)が消える")
                    .contains("LEFTJOINcustomerscONc.id=s.customer_id");
        }
    }

    @Test
    @DisplayName("SlipItemMapper: 売鉄側品目集計は SALE のみ・VOID・下書き除外")
    void testSaleByProductScope() {
        String sql = sqlOf(SlipItemMapper.class, "aggregateSaleByProduct");
        assertThat(sql).contains("COALESCE(s.slip_type,'PURCHASE') = 'SALE'");
        assertThat(sql).contains("COALESCE(s.status,'SAVED') NOT IN ('VOID','SAVED')");
    }

    @Test
    @DisplayName("SlipItemMapper: カテゴリ日別集計（銅価連動）は PURCHASE のみ・VOID・下書き除外")
    void testCategoryDailyScope() {
        String sql = sqlOf(SlipItemMapper.class, "aggregateCategoryDaily");
        assertThat(sql).contains(PURCHASE_FILTER_ALIASED);
        assertThat(sql).contains("COALESCE(s.status,'SAVED') NOT IN ('VOID','SAVED')");
        assertThat(sql).contains("COALESCE(si.category, '未分類') = #{category}");
    }

    @Test
    @DisplayName("V12: カテゴリ日別集計は products に結合しない（歴史のカテゴリはスナップショットから読む）")
    void testCategoryDailyReadsSnapshotNotLiveMaster() {
        // 歴史のカテゴリを現在の products から名前で引くと、品目を改名した瞬間に
        // 結合の相方が消える。LEFT JOIN + COALESCE(p.category,'未分類') にしても
        // その行は '未分類' に落ちるだけで、'銅類' を問い合わせるこのチャートからは
        // やはり消えたまま（レポートが '未分類' を引くことは無い）。
        // 結合そのものをやめ、記録時に凍らせた slip_items.category を読む。
        String sql = sqlOf(SlipItemMapper.class, "aggregateCategoryDaily");
        assertThat(sql).as("products への結合を持たないこと").doesNotContain("JOIN products");
        assertThat(sql).as("live マスタの category を参照しないこと").doesNotContain("p.category");
    }

    @Test
    @DisplayName("V12: カテゴリ別構成もスナップショットから読む（改名で構成比を狂わせない）")
    void testCategoryBreakdownReadsSnapshotNotLiveMaster() {
        // aggregateCategoryDaily と同じ欠陥。LEFT JOIN なので行（=金額合計）は残るが、
        // 改名済み品目の過去実績が黙って 'その他' に落ちて構成比が狂っていた。
        // 合計が合っているぶん気付きにくい分、こちらの方が質が悪い。
        String sql = sqlOf(SlipItemMapper.class, "aggregateCategoryBreakdown");
        assertThat(sql).as("products への結合を持たないこと").doesNotContain("JOIN products");
        assertThat(sql).as("live マスタの category を参照しないこと").doesNotContain("p.category");
        assertThat(sql).as("スナップショット列で束ねること").contains("GROUP BY COALESCE(si.category, '未分類')");
    }

    @Test
    @DisplayName("V12: カテゴリ別構成の色は master 由来のまま・スナップショット名で LEFT JOIN（消えた分類でも行を落とさない）")
    void testCategoryBreakdownColorJoinsMasterBySnapshotName() {
        String sql = sqlOf(SlipItemMapper.class, "aggregateCategoryBreakdown");
        // 色は product_categories（name が UNIQUE）にしか無い。products を経由せず
        // スナップショットのカテゴリ名で直接引く。
        assertThat(sql).contains("LEFT JOIN product_categories pc ON pc.name = COALESCE(si.category, '未分類')");
        // LEFT であること = master から消えた分類は color=NULL に退化するだけで行は残る
        // （NULL は StatisticsService がパレット色にフォールバックする）
        assertThat(countOf(sql, "JOIN product_categories"))
                .as("product_categories への結合はすべて LEFT JOIN であること")
                .isEqualTo(countOf(sql, "LEFT JOIN product_categories"));
    }

    @Test
    @DisplayName("V12: 品目ランキングのカテゴリラベルもスナップショットから読む")
    void testTopProductsReadsSnapshotNotLiveMaster() {
        String sql = sqlOf(SlipItemMapper.class, "aggregateTopProducts");
        assertThat(sql).as("products への結合を持たないこと").doesNotContain("JOIN products");
        assertThat(sql).as("live マスタの category を参照しないこと").doesNotContain("p.category");
        // 1品目=1行を保つ（カテゴリを GROUP BY に足すと、途中で分類を付け替えた
        // 品目がランキング内で2行に割れる。フロントは productName を React key にしている）
        assertThat(sql).contains("GROUP BY si.product_name ");
        assertThat(sql).doesNotContain("GROUP BY si.product_name,");
    }

    @Test
    @DisplayName("V12: SlipItemMapper の集計はどれも products に結合しない（履歴は必ずスナップショット）")
    void testSlipItemAggregatesNeverJoinLiveProducts() {
        // 品目を改名すると slip_items.product_name（当時のスナップショット）は
        // 現在の products.name と一致しなくなる。以前は「せめて LEFT JOIN に」で
        // 行だけは守っていたが、V12 でスナップショット列ができた以上、
        // 履歴の属性を live マスタから引くこと自体を禁じる。
        for (String method : List.of("aggregateCategoryBreakdown", "aggregateTopProducts",
                "aggregateCategoryDaily", "aggregateByProduct", "aggregateByDateAndProduct",
                "aggregateSaleByProduct")) {
            assertThat(countOf(sqlOf(SlipItemMapper.class, method), "JOIN products"))
                    .as(method + ": products への結合を持たないこと")
                    .isZero();
        }
    }

    /** 部分文字列の出現回数 */
    private static int countOf(String haystack, String needle) {
        int count = 0;
        for (int i = haystack.indexOf(needle); i >= 0; i = haystack.indexOf(needle, i + 1)) {
            count++;
        }
        return count;
    }

    @Test
    @DisplayName("SlipItemMapper: 凍らせる前の旧行（category NULL）も COALESCE で受け止め、行を捨てない")
    void testUnresolvedProductNamesDegradeGracefully() {
        // V12: カテゴリ3種はいずれもスナップショット列を読む。V12 の埋め戻しで
        // 相方が見つからなかった旧行（NULL）も '未分類' として集計に残り、
        // 行が捨てられることはない。ラベルは自動登録品目の既定値と同じ '未分類'。
        assertThat(sqlOf(SlipItemMapper.class, "aggregateCategoryBreakdown"))
                .contains("COALESCE(si.category, '未分類')");
        assertThat(sqlOf(SlipItemMapper.class, "aggregateTopProducts"))
                .contains("COALESCE(MIN(si.category), '未分類')");
        assertThat(sqlOf(SlipItemMapper.class, "aggregateCategoryDaily"))
                .contains("COALESCE(si.category, '未分類')");
    }

    @Test
    @DisplayName("Fix12: 直近の値動き一覧は値動きでない監査行（RENAME・CATEGORY）を出さない")
    void testRecentPriceChangesExcludeNonPriceAudit() {
        // どちらも old_price = new_price で書かれるので、値動き一覧に混ざると
        // 「¥100 → ¥100 手動」という起きていない値上げとして描画される。
        // 見るのは「除外されていること」— 書き方（<> か NOT IN か）は縛らない。
        // 3 つ目の監査種別が増えたときに、条件式の形だけを理由に赤くしても意味が無い。
        String sql = sqlOf(PriceHistoryMapper.class, "findRecentChanges");
        assertThat(sql).contains("change_type");
        assertThat(sql).contains("'RENAME'");
        assertThat(sql).contains("'CATEGORY'");
        assertThat(sql).containsAnyOf("NOT IN", "<>", "!=");

        // 行そのものは残す（監査痕跡なので削除はしない） = 個別履歴からは除外しない
        assertThat(sqlOf(PriceHistoryMapper.class, "findByProductId"))
                .doesNotContain("RENAME")
                .doesNotContain("CATEGORY");
    }

    @Test
    @DisplayName("⑥: 選択肢から外す／戻す（DEACTIVATE／ACTIVATE）も値動きの読み口 2 本から外す・個別履歴には残す")
    void testRecentPriceChangesExcludeActivationAudit() {
        for (String method : new String[]{"findRecentChanges", "findChangesBetween"}) {
            String sql = sqlOf(PriceHistoryMapper.class, method);
            assertThat(sql).as(method).contains("'DEACTIVATE'").contains("'ACTIVATE'").containsAnyOf("NOT IN", "<>", "!=");
        }
        assertThat(sqlOf(PriceHistoryMapper.class, "findByProductId")).doesNotContain("ACTIVATE");
        assertThat(sqlOf(PriceHistoryMapper.class, "findRecentAuditChanges")).doesNotContain("ACTIVATE");
    }

    @Test
    @DisplayName("商品の統合／元に戻す（MERGE／UNMERGE・2026-11-16）も値動きの読み口 2 本から外す・変更記録には残す")
    void testRecentPriceChangesExcludeMergeAudit() {
        for (String method : new String[]{"findRecentChanges", "findChangesBetween"}) {
            String sql = sqlOf(PriceHistoryMapper.class, method);
            assertThat(sql).as(method).contains("'MERGE'").contains("'UNMERGE'").containsAnyOf("NOT IN", "<>", "!=");
        }
        assertThat(sqlOf(PriceHistoryMapper.class, "findByProductId")).doesNotContain("MERGE");
        assertThat(sqlOf(PriceHistoryMapper.class, "findRecentAuditChanges")).doesNotContain("MERGE");
    }

    @Test
    @DisplayName("SlipMapper: aggregateSaleAmount は SALE のみ対象")
    void testSlipMapperSaleScope() {
        assertThat(sqlOf(SlipMapper.class, "aggregateSaleAmount"))
                .contains("COALESCE(slip_type,'PURCHASE') = 'SALE'");
    }

    @Test
    @DisplayName("SlipMapper: 売鉄の件数と金額は同じ口径（計上済みSALE・VOID除外）")
    void testSlipMapperSaleCountMatchesAmountScope() {
        // 件数と金額で口径がずれると「N件で¥X」が別々の母数の数になる
        String count = sqlOf(SlipMapper.class, "aggregateSaleCount");
        String amount = sqlOf(SlipMapper.class, "aggregateSaleAmount");
        for (String clause : new String[]{
                "transaction_date >= #{dateFrom}",
                "transaction_date < #{dateTo}",
                "COALESCE(slip_type,'PURCHASE') = 'SALE'",
                "COALESCE(status,'SAVED') != 'VOID'",
                "sale_confirmed_at IS NOT NULL"}) {
            assertThat(count).as("aggregateSaleCount に %s が要る", clause).contains(clause);
            assertThat(amount).as("aggregateSaleAmount に %s が要る", clause).contains(clause);
        }
        // V48 では SAVED のまま計上できる。印刷状態による除外を復活させない。
        assertThat(count).doesNotContain("NOT IN ('VOID','SAVED')");
        assertThat(amount).doesNotContain("NOT IN ('VOID','SAVED')");
    }

    /**
     * 状態内訳は<b>意図的に</b>仕入+売鉄の合算。
     *
     * <p>現場の作業残（まだ印刷していない伝票が何枚あるか）の数なので、
     * 買いも売りも同じように処理が要る＝合算が正しい。
     * ただし隣に並ぶ「仕入 N件」は仕入だけなので、<b>口径が違う数が並んでいる</b>。
     * オーナーが「仕入合計は売鉄と合算では？」と疑ったのは、実はこの並びが原因だった
     * （保存+印刷+記帳 が ちょうど 仕入+売鉄 と一致していた）。</p>
     *
     * <p>このテストは「合算であること」を固定する — 将来うっかり片方に寄せると、
     * 画面の「全体」という表示が嘘になる。寄せるなら画面の文言も一緒に直すこと。</p>
     */
    @Test
    @DisplayName("SlipMapper: 状態内訳は仕入+売鉄の合算（画面は『全体』と名乗っている）")
    void testStatusSummaryCountsBothTypes() {
        String sql = sqlOf(SlipMapper.class, "aggregateStatusSummary");
        assertThat(sql)
                .as("状態内訳に slip_type の条件を足すなら、画面の『全体』表示も直すこと")
                .doesNotContain("slip_type");
        // VOID は除く（作廃は作業残ではない）
        assertThat(sql).contains("COALESCE(status,'SAVED') != 'VOID'");
    }

    @Test
    @DisplayName("SlipItemMapper: 品目集計4種は PURCHASE のみ対象")
    void testSlipItemMapperPurchaseScope() {
        assertThat(sqlOf(SlipItemMapper.class, "aggregateCategoryBreakdown")).contains(PURCHASE_FILTER_ALIASED);
        assertThat(sqlOf(SlipItemMapper.class, "aggregateByProduct")).contains(PURCHASE_FILTER_ALIASED);
        assertThat(sqlOf(SlipItemMapper.class, "aggregateByDateAndProduct")).contains(PURCHASE_FILTER_ALIASED);
        assertThat(sqlOf(SlipItemMapper.class, "aggregateTopProducts")).contains(PURCHASE_FILTER_ALIASED);
    }

    /**
     * 顧客統計は「加算・減算・全件再計算」の 3 つが同じ口径でなければならない。
     *
     * <p>加算(updateTransactionStats)は元から売買を区別していないのに、
     * 再計算(syncAllTransactionStats)だけ PURCHASE 限定になっていた。
     * そのため販売しかない顧客のキャッシュには売上額が積まれているのに、
     * 「統計再計算」を一度押すとその全額が消えた（本番相当データで 27 社・
     * 累計 ¥244,523,168）。ここは<b>絞り込みが無いこと</b>を固定する。</p>
     */
    @Test
    @DisplayName("CustomerMapper: 顧客統計は加算・減算・再計算の3つとも売買を区別しない")
    void testCustomerStatsScopeIsUniform() {
        String add = sqlOf(CustomerMapper.class, "updateTransactionStats");
        String revert = sqlOf(CustomerMapper.class, "revertTransactionStats");
        String sync = sqlOf(CustomerMapper.class, "syncAllTransactionStats");

        assertThat(add).as("加算は元から売買を区別していない").doesNotContain("slip_type");
        assertThat(revert).as("減算が加算と違う口径だと、作廃のたびにキャッシュがずれる")
                .doesNotContain("slip_type");
        assertThat(sync).as("再計算に slip_type を足すと、販売しかない顧客の累計が全額消える")
                .doesNotContain("slip_type");

        // VOID 除外は 3 つとも維持されていること（口径統一のついでに落とさない）
        assertThat(revert).contains("COALESCE(status,'SAVED') NOT IN ('VOID','SAVED')");
        assertThat(sync).contains("COALESCE(status,'SAVED') NOT IN ('VOID','SAVED')");
    }

    @Test
    @DisplayName("SlipMapper: 重複候補検索は VOID（作廃済み）伝票を除外する")
    void testFindDuplicateCandidatesExcludesVoid() {
        assertThat(sqlOf(SlipMapper.class, "findDuplicateCandidates"))
                .contains("COALESCE(status,'SAVED') != 'VOID'");
    }

    @Test
    @DisplayName("InventoryTransactionMapper: 在庫集計は product_id のみでグルーピング（改名分裂防止）")
    void testStockGroupingByProductIdOnly() {
        String stockLevels = sqlOf(InventoryTransactionMapper.class, "getStockLevels");
        assertThat(stockLevels).contains("GROUP BY product_id");
        assertThat(stockLevels).doesNotContain("GROUP BY product_id, product_name");
        assertThat(stockLevels).contains("MAX(product_name)");

        String systemStock = sqlOf(InventoryTransactionMapper.class, "getSystemStockByProduct");
        assertThat(systemStock).contains("GROUP BY product_id");
        assertThat(systemStock).doesNotContain("GROUP BY product_id, product_name");
        assertThat(systemStock).contains("MAX(product_name)");
    }

    @Test
    @DisplayName("InventoryTransactionMapper: 棚卸用の基準日付き在庫クエリは日付フィルターを持つ")
    void testSystemStockAsOfHasDateFilter() {
        String sql = sqlOf(InventoryTransactionMapper.class, "getSystemStockByProductAsOf");
        assertThat(sql).contains("created_at < CAST(#{asOf} AS TIMESTAMP) + INTERVAL '1 day'");
        assertThat(sql).contains("GROUP BY product_id");
    }

    @Test
    @DisplayName("V7: CashLedgerEntryMapper: 現金口径集計は payment_method='CASH' のみ対象（理論残高の口径ガード）")
    void testLedgerCashScopeSums() {
        String cashFilter = "COALESCE(payment_method,'CASH') = 'CASH'";
        assertThat(sqlOf(CashLedgerEntryMapper.class, "sumCashByDate")).contains(cashFilter);
        assertThat(sqlOf(CashLedgerEntryMapper.class, "sumCashByDateRange")).contains(cashFilter);
        // 全口径（表示用）はフィルターなしのまま
        assertThat(sqlOf(CashLedgerEntryMapper.class, "sumByDate")).doesNotContain("payment_method");
        assertThat(sqlOf(CashLedgerEntryMapper.class, "sumByDateRange")).doesNotContain("payment_method");
    }

    @Test
    @DisplayName("Fix2: PurchasePaymentMapper: 買掛金支払の現金口径は CASH かつ ACTIVE のみ（TRANSFER・取消済み除外）")
    void testPayablePaymentCashScopeSums() {
        for (String method : new String[]{"sumCashByDate", "sumCashByDateRange"}) {
            String sql = sqlOf(PurchasePaymentMapper.class, method);
            assertThat(sql).contains("method = 'CASH'");
            assertThat(sql).contains("status = 'ACTIVE'");
        }
    }

    @Test
    @DisplayName("Fix4: 支払記録/取消が使う行取得SQLは FOR UPDATE でロックする（並行金額変更ガード）")
    void testMoneyMutationLocksForUpdate() {
        // recordPayment: 未決済買掛金リスト（明示配分の対象行も同一リストでロック）
        String findOpenForUpdate = sqlOf(PurchasePayableMapper.class, "findOpenForUpdate");
        assertThat(findOpenForUpdate).contains("FOR UPDATE");
        assertThat(findOpenForUpdate).contains("status IN ('UNPAID', 'PARTIAL')");
        // ロックなし版（サマリー等の読み取り専用）はロックしないまま
        assertThat(sqlOf(PurchasePayableMapper.class, "findOpen")).doesNotContain("FOR UPDATE");

        // voidPayment: 支払行・逆向対象の買掛金行
        assertThat(sqlOf(PurchasePaymentMapper.class, "selectByIdForUpdate")).contains("FOR UPDATE");
        assertThat(sqlOf(PurchasePayableMapper.class, "selectByIdForUpdate")).contains("FOR UPDATE");

        // 前払消費（usePrepaid）: プール読みを安定させる行ロック
        assertThat(sqlOf(CustomerPrepaidBalanceMapper.class, "selectForUpdate")).contains("FOR UPDATE");
    }

    @Test
    @DisplayName("Fix4: 前払残高は絶対値上書きではなく原子的デルタ（ON CONFLICT ... balance + delta）で更新する")
    void testPrepaidBalanceAtomicDelta() {
        String sql = sqlOf(CustomerPrepaidBalanceMapper.class, "applyDelta");
        assertThat(sql).contains("ON CONFLICT (customer_id)");
        assertThat(sql).contains("balance = customer_prepaid_balances.balance + #{delta}");
    }

    // ================================================================
    // 取引履歴の序号（daySeq / customerSeq, F7）
    // ================================================================

    @Test
    @DisplayName("当日序号: VOID を採番に入れない・開単順（slip_no）で振る")
    void daySequenceScope() {
        String sql = sqlOf(SlipMapper.class, "findDaySequences");
        assertThat(sql).contains("ROW_NUMBER() OVER (PARTITION BY CAST(transaction_date AS DATE)");
        assertThat(sql).contains("ORDER BY slip_no NULLS LAST, id");
        assertThat(sql).contains("!= 'VOID'");
        assertThat(sql).as("テストの伝票は採番に入れない（D12-10）").contains("COALESCE(is_test, FALSE) = FALSE");
    }

    @Test
    @DisplayName("顧客通算序号: 顧客単位のPARTITION・VOID除外（seq==1 が「初回」の根拠）")
    void customerSequenceScope() {
        String sql = sqlOf(SlipMapper.class, "findCustomerSequences");
        assertThat(sql).contains("PARTITION BY customer_id");
        assertThat(sql).contains("ORDER BY slip_no NULLS LAST, id");
        assertThat(sql).contains("!= 'VOID'");
        assertThat(sql).as("テストの伝票は採番に入れない（D12-10）").contains("COALESCE(is_test, FALSE) = FALSE");
        // V79: 退避分の基線を足して通算にする。無いと 2026-09-01 の退避後の 1 枚目が全員「初回」
        // （本番実測 2026-09-06: 279 人中 229 人が誤標）。スカラー副問合せで JOIN の id 曖昧さを避ける
        assertThat(sql)
                .as("履歴退避の基線を足していない — 老客の次の 1 枚が緑の「初回」になる")
                .contains("+ COALESCE((SELECT c.archived_transactions FROM customers c WHERE c.id = slips.customer_id), 0) AS seq");
    }

@Test
    @DisplayName("SlipMapper: 印刷の記録は監査・成功の印刷記録・受理された代理印刷の 3 つを見る（失敗・飛ばしは数えない）")
    void testHasPrintRecordLooksAtAllThreeRecords() {
        String sql = sqlOf(SlipMapper.class, "hasPrintRecord");
        assertThat(sql)
                .contains("slip_audit_log WHERE slip_id = #{id} AND action = 'PRINT'")
                .contains("print_logs WHERE slip_id = #{id} AND result = 'SUCCESS'")
                .contains("slip_agent_print_jobs WHERE status = 'ACCEPTED' AND #{id} = ANY(slip_ids)");
    }


    /**
     * 顧客カード詳細の 3 クエリも、一覧のキャッシュ列と同口径（売買を区別しない）。
     *
     * <p>P2-18 は「一覧と詳細の食い違い」を直すために両方を PURCHASE 限定へ寄せたが、
     * キャッシュ列を書いている側（updateTransactionStats）は区別しないままだったので、
     * 実際には揃っていなかった。加えて販売しかない顧客は詳細（月別推移・品目構成・累計）が
     * 全部 0 になっていた。書き込み側に合わせる方向で揃え直す。</p>
     */
    @Test
    @DisplayName("CustomerMapper: 顧客カード詳細3クエリも一覧キャッシュ列と同口径（売買を区別しない）")
    void testCustomerDetailStatsScope() {
        assertThat(sqlOf(CustomerMapper.class, "getCustomerStats"))
                .as("販売先の累計が 0 に見えてしまう").doesNotContain("slip_type");
        assertThat(sqlOf(CustomerMapper.class, "getCustomerMonthlyStats"))
                .as("販売先の月別推移が空になる").doesNotContain("slip_type");
        assertThat(sqlOf(CustomerMapper.class, "getCustomerProductStats"))
                .as("販売先の品目構成が空になる").doesNotContain("slip_type");
        // キャッシュ列側と対で見る（片方だけ口径が動くのを防ぐ）
        assertThat(sqlOf(CustomerMapper.class, "syncAllTransactionStats")).doesNotContain("slip_type");

        // VOID 除外は 3 クエリとも維持
        assertThat(sqlOf(CustomerMapper.class, "getCustomerStats")).contains("COALESCE(s.status,'SAVED') NOT IN ('VOID','SAVED')");
        assertThat(sqlOf(CustomerMapper.class, "getCustomerMonthlyStats")).contains("COALESCE(status,'SAVED') NOT IN ('VOID','SAVED')");
        assertThat(sqlOf(CustomerMapper.class, "getCustomerProductStats")).contains("COALESCE(s.status,'SAVED') NOT IN ('VOID','SAVED')");
    }

    /**
     * <b>重量の集計は必ず net_weight を読む</b>（gross_weight で数えない）。
     *
     * <p>伝票には「総重量と空車重量を入れて正味を出す」経路と、
     * <b>正味だけを直接入れる</b>経路の 2 つがある。後者では
     * {@code gross_weight = 0 / empty_weight = 0 / net_weight = 20} という行になる —
     * これはバグではなく正規の入力方法で、金額も {@code floor(net_weight × 単価)} なので正しい。</p>
     *
     * <p>ところが集計側が gross_weight を読むと、<b>この形の行がまるごと 0 として数えられる</b>。
     * 本番の実測で該当は <b>11,706 行・¥518,608,313</b>（全 74,304 行中）。
     * 総重量の 3 割近くが黙って消える規模で、しかも金額は正しいままなので気づけない。</p>
     *
     * <p>現在の集計はすべて net_weight を読んでいる。<b>それを固定するのがこのテスト</b> —
     * 新しい統計を足すときに手が滑って gross を書いても、ここで止まる。</p>
     */
    @Test
    @DisplayName("重量の集計は net_weight で数える（正味直接入力の 1.17 万行を落とさない）")
    void testWeightAggregationUsesNetWeight() {
        record Agg(Class<?> mapper, String method) {}
        List<Agg> weightAggregations = List.of(
                new Agg(SlipItemMapper.class, "aggregateCategoryBreakdown"),
                new Agg(SlipItemMapper.class, "aggregateByProduct"),
                new Agg(SlipItemMapper.class, "aggregateByDateAndProduct"),
                new Agg(SlipItemMapper.class, "aggregateTopProducts"),
                new Agg(SlipItemMapper.class, "aggregateSaleByProduct"),
                new Agg(SlipItemMapper.class, "aggregateCategoryDaily"),
                new Agg(CustomerMapper.class, "getCustomerProductStats")
        );

        for (Agg a : weightAggregations) {
            String sql = sqlOf(a.mapper(), a.method()).replaceAll("\\s+", "");
            assertThat(sql)
                    .as(a.mapper().getSimpleName() + "." + a.method()
                            + " が gross_weight を集計している — 正味直接入力の行が 0 として数えられる")
                    .doesNotContain("SUM(si.gross_weight)")
                    .doesNotContain("SUM(gross_weight)");
            assertThat(sql)
                    .as(a.mapper().getSimpleName() + "." + a.method() + " が重量を集計していない")
                    .containsIgnoringCase("net_weight");
        }
    }

    /**
     * 印刷状態を基準にする既存統計は <b>SAVED(下書き) を集計に入れない</b>。
     * 売鉄の合計金額・件数は V48 の計上フラグを使い、上の専用テストで守る。
     *
     * <p><b>業務上の根拠</b>: この業界は「計量 → 査定 → 伝票を印刷 → その場で現金を渡す」が一組で、
     * <b>印刷した時点で金が出ている</b>（オーナー確認 2026-08-11）。
     * したがって SAVED は<b>金が一円も動いていない下書き</b>であり、取引として数えてはいけない。</p>
     *
     * <p><b>なぜテストで固定するのか</b>: 2026-08-11 の実測で、口径が
     * <code>!= 'VOID'</code> だけだったため下書きが全報表に混入していた。実害:</p>
     * <ul>
     *   <li>2026-08 の仕入合計 <b>¥349,403,325</b>（真値 ¥34,406,825 の <b>10.2 倍</b>）</li>
     *   <li>タイヤ小(18インチ以上) <b>90,046kg</b>（真値 <b>47kg</b> の 1,916 倍）</li>
     *   <li>2026-06 の税理士報告(v1〜v4)に実在しない仕入 ¥22,148 が混入</li>
     * </ul>
     * <p>原因は 1 枚のテスト伝票（¥314,996,500 / タイヤ 89,999kg）が
     * <b>VOID ではなく SAVED</b> のまま本番相当データに残っていたこと。
     * 「作廃さえされていなければ数える」という口径では、<b>手が滑った下書き 1 枚が全報表を壊す</b>。</p>
     *
     * <p>口径は <code>NOT IN ('VOID','SAVED')</code> に統一する（<code>IN ('PRINTED',…)</code> にはしない）。
     * 将来 status が増えたとき、その状態に到達しているなら既に印刷＝入金済みのはずなので、
     * <b>除外リスト方式のほうが安全側に倒れる</b>。</p>
     */
    @Test
    @DisplayName("印刷状態を基準にする既存集計は下書き(SAVED)を数えない")
    void testAggregationsExcludeDraftSlips() {
        record Agg(Class<?> mapper, String method, String filter) {}
        String plain = "COALESCE(status,'SAVED')NOTIN('VOID','SAVED')";
        String aliased = "COALESCE(s.status,'SAVED')NOTIN('VOID','SAVED')";

        List<Agg> aggregations = List.of(
                new Agg(SlipMapper.class, "aggregateSummary", plain),
                // 取引履歴の期間集計。CTE の別名を slips にして SlipSearchSql.IN_TOTALS をそのまま使う
                new Agg(SlipMapper.class, "summarizeHead", "COALESCE(slips.status,'SAVED')NOTIN('VOID','SAVED')"),
                new Agg(SlipMapper.class, "aggregateDailyTrend", plain),
                new Agg(SlipMapper.class, "aggregateHourlyActivity", plain),
                // この2種は customers を JOIN するようになった（2026-08-12、控え名ではなく
                // customer_id で束ねるため）ので別名つきの形になる。口径そのものは不変
                new Agg(SlipMapper.class, "aggregateTopCustomers", aliased),
                new Agg(SlipMapper.class, "aggregateCustomerContribution", aliased),
                new Agg(SlipItemMapper.class, "aggregateCategoryBreakdown", aliased),
                new Agg(SlipItemMapper.class, "aggregateByProduct", aliased),
                new Agg(SlipItemMapper.class, "aggregateByDateAndProduct", aliased),
                new Agg(SlipItemMapper.class, "aggregateTopProducts", aliased),
                new Agg(SlipItemMapper.class, "aggregateSaleByProduct", aliased),
                new Agg(SlipItemMapper.class, "aggregateCategoryDaily", aliased)
        );

        for (Agg a : aggregations) {
            String sql = sqlOf(a.mapper(), a.method()).replaceAll("\\s+", "");
            assertThat(sql)
                    .as(a.mapper().getSimpleName() + "." + a.method()
                            + " が下書き(SAVED)を集計に入れている — 金が動いていない伝票が売上/仕入に化ける")
                    .contains(a.filter());
        }
    }

    /**
     * 逆向きの守り: <b>状態内訳だけは SAVED を数え続ける</b>。
     *
     * <p>{@code aggregateStatusSummary} は「保存 N件 / 印刷 N件 / 記帳 N件」を出すためのもので、
     * <b>下書きが何枚あるかを見せるのが仕事</b>。ここまで SAVED を外すと
     * 「保存」が永久に 0 件になり、現場の作業残が見えなくなる。</p>
     *
     * <p>上のテストを通すために機械的に全 SQL を置換すると、ここが巻き添えで壊れる。
     * <b>「統計から除く」と「内訳として数える」は別の仕事</b>だと固定しておく。</p>
     */
    @Test
    @DisplayName("状態内訳だけは SAVED を数える — 作業残(未印刷の枚数)を見せるのが仕事だから")
    void testStatusSummaryStillCountsDrafts() {
        String sql = sqlOf(SlipMapper.class, "aggregateStatusSummary").replaceAll("\\s+", "");
        assertThat(sql)
                .as("aggregateStatusSummary が SAVED を除外している — 「保存 N件」が永久に 0 になる")
                .doesNotContain("NOTIN('VOID','SAVED')");
        assertThat(sql)
                .as("aggregateStatusSummary が VOID を数えている — 作廃は作業残ではない")
                .contains("COALESCE(status,'SAVED')!='VOID'");
    }

    /**
     * 一覧・検索・重複チェック・採番は <b>下書きを見せ続ける</b>。
     *
     * <p>操作者は自分が書きかけた伝票を一覧で見つけられなければならないし、
     * 重複チェックは下書きとの重複も拾う必要がある。
     * 当日採番（{@code findDaySequences}）も下書きが番号を占めている前提で動く。</p>
     */
    @Test
    @DisplayName("一覧・検索・重複チェック・採番は下書きを落とさない")
    void testListingQueriesKeepDrafts() {
        List<String> listingMethods = List.of(
                "findTodaySlips", "findByDateRange", "searchSlips",
                "findDuplicateCandidates", "findDaySequences", "findCustomerSequences");

        for (String m : listingMethods) {
            String sql = sqlOf(SlipMapper.class, m).replaceAll("\\s+", "");
            assertThat(sql)
                    .as("SlipMapper." + m + " が下書きを除外している — 書きかけの伝票が画面から消える")
                    .doesNotContain("NOTIN('VOID','SAVED')");
        }
    }

    /**
     * 再計算は<b>「成立伝票ゼロなのに累計が残る顧客」も拾えなければならない</b>。
     *
     * <p>{@code syncAllTransactionStats} は内部結合なので、成立伝票の無い顧客に届かない。
     * 2026-08-14 の本番で 85 件・¥635,936,100 がこの形で化石化していた
     * （70件は名寄せ済み旧行＝統合先との二重計上、残りは全部下書きの客と歴史的残骸）。</p>
     */
    @Test
    @DisplayName("再計算は「成立伝票ゼロなのに累計が基線と食い違う顧客」も拾う（内部結合では届かない層）— 0 ではなく基線へ戻す")
    void testResetReachesCustomersWithoutSettledSlips() {
        String sql = sqlOf(CustomerMapper.class, "resetCustomersWithoutSettledSlipsToBaseline")
                .replaceAll("\\s+", "");
        assertThat(sql).as("NOT EXISTS で「成立伝票が無い」を判定していない").contains("NOTEXISTS");
        assertThat(sql).as("下書きを成立扱いしている").contains("NOTIN('VOID','SAVED')");
        assertThat(sql).as("V79: 0 に潰すと履歴退避分の累計が消える（2026-09-01 の事故そのもの）")
                .doesNotContain("total_amount=0")
                .contains("total_transactions=c.archived_transactions")
                .contains("total_amount=c.archived_amount")
                .contains("last_transaction_at=c.archived_last_transaction_at");
        assertThat(sql)
                .as("累計が元から基線どおりの顧客まで毎回書き換えている（更新件数が実害件数を表さなくなる）")
                .contains("ISDISTINCTFROMc.archived_transactions");
    }

    /**
     * V79: 累計の再計算 3 本と詳細集計は履歴退避の基線を床にする。
     *
     * <p>片方だけ 0 へ戻る形が残ると、そこを通った瞬間に退避分（本番 36,083 枚・¥29.7 億）が
     * 消える。文字列で固定できるのは「基線の列を参照しているか」まで — 実 DB で走るかは
     * {@code ArchivedBaselineSqlExecutionIntegrationTest} が見る。</p>
     */
    @Test
    @DisplayName("V79: 再計算・減算・詳細集計は履歴退避の基線（archived_*）を床にする")
    void testTransactionStatsUseArchivedBaseline() {
        String sync = sqlOf(CustomerMapper.class, "syncAllTransactionStats").replaceAll("\\s+", "");
        assertThat(sync)
                .contains("total_transactions=c.archived_transactions+COALESCE(s.cnt,0)")
                .contains("total_amount=c.archived_amount+COALESCE(s.amt,0)")
                .contains("last_transaction_at=GREATEST(s.last_tx,c.archived_last_transaction_at)");
        String revert = sqlOf(CustomerMapper.class, "revertTransactionStats").replaceAll("\\s+", "");
        assertThat(revert).as("作廃で基線を割らない")
                .contains("-1,archived_transactions)")
                .contains("-#{amount},archived_amount)")
                .contains(",archived_last_transaction_at)");
        String detail = sqlOf(CustomerMapper.class, "getCustomerStats").replaceAll("\\s+", "");
        assertThat(detail).as("COUNT(*) だと LEFT JOIN で当たらない新客が「1 回」になる")
                .contains("COUNT(s.id)+c.archived_transactions")
                .doesNotContain("COUNT(*)");
        assertThat(detail)
                .contains("LEAST(MIN(s.transaction_date),c.archived_first_transaction_at)")
                .contains("GREATEST(MAX(s.transaction_date),c.archived_last_transaction_at)")
                .contains("FROMcustomerscLEFTJOINslipss");
        assertThat(sqlOf(CustomerMapper.class, "recomputeArchivedBaseline"))
                .as("基線の再計算は V79 の関数 1 つに寄せる（Java で数え直さない）")
                .contains("SELECT recompute_customer_archived_baseline()");
    }

    /**
     * 売掛金の母数は<b>下書き(SAVED)の売鉄から派生した出荷を含めてはいけない</b>。
     *
     * <p>2026-08-14 に本番で実測: 伝票 90015（SALE・SAVED・東光金属・<b>¥11,519,274</b>）が
     * 保存の瞬間に awaiting_payment の派生出荷を生み、未収 7 件 ¥44,195,682 のうち
     * 1 件としてワークベンチに並んでいた。{@code SlipService:830} が status を見ずに
     * {@code createFromSaleSlip()} を呼ぶため、出荷そのものは今も作られる。</p>
     *
     * <p>この2本を直すと<b>売掛金ワークベンチ・サマリー・自動催収リマインダが一度に揃う</b>
     * （3者とも PaymentService の listReceivableShipments() / getReceivableSummary() 経由）。
     * 消すと 3 つ同時に幻の債権が復活するので、ここで固定する。</p>
     *
     * <p>⚠️ VOID はここでは見ない。作廃側は ShipmentService.assertSlipVoidableForReceivable が
     * 409 で作廃自体を止める設計（#57）。ここで VOID も落とすと、消込済みなのに
     * 作廃された出荷が画面から消えて<b>金が見えなくなる</b>。</p>
     */
    @Test
    @DisplayName("ShipmentMapper: 未決済の母数は未計上の売り伝票由来の派生出荷を除く（幻の債権を作らない）")
    void testUnpaidScopeExcludesDraftDerivedShipments() {
        // V48（2026-08-18）で判定材料が status から sale_confirmed_at へ移った。
        // 守っている中身は同じ —— <b>確定していない売り伝票の出荷を債権に数えない</b>。
        // 変わったのは「確定」の定義で、以前は「印刷して status が SAVED を抜けたこと」、
        // 今は「計上したこと」。印刷と計上を別々に選べるようにしたので、
        // 印刷しただけの伝票は<b>まだ債権ではない</b>（大王:「我可能只想打印，而不再次记账」）。
        String unconfirmedFilter = "sale_confirmed_at IS NULL";
        for (String m : List.of("findAllUnpaid", "findUnpaidByCustomerId")) {
            String sql = sqlOf(ShipmentMapper.class, m);
            assertThat(sql)
                    .as(m + ": 未計上を除く NOT EXISTS が消えている — 幻の債権が復活する")
                    .contains("NOT EXISTS")
                    .contains(unconfirmedFilter);
            assertThat(sql)
                    .as(m + ": VOID まで除くと消込済みの作廃出荷が画面から消え、金が見えなくなる")
                    .doesNotContain("'VOID'");
        }
    }

    /**
     * 出納帳は仕入だけを載せる（2026-08-22）。
     *
     * <p>本番の /ledger に富山繫・北村金属など<b>売り先の伝票が並んでいた</b>。原因は
     * 「売りを入れない」という決まりが<b>記帳するその瞬間の1か所</b>
     * （{@code CashManagementService.confirmSlipToLedgerDetailed} の SALE ガード）でしか
     * 守られていなかったこと。ガードが見ている {@code slips.slip_type} は
     * {@code SlipService.updateExistingFromVba} が Excel の再 push のたびに
     * {@code customers.is_sales_partner} から引き直すので、V19（2026-08-02）で買主フラグを
     * 立てた後、記帳済みの伝票が売りへ反転して<b>出納帳の行だけが残った</b>。</p>
     *
     * <p>だから読む側にも口径を置いた。<b>一覧だけでなく SUM も</b> —— 一覧を Java で
     * 絞っても {@code sumCashByDate} は SQL の集計なので理論残高に売りが残り、
     * 「表に無いのに残高が合わない」というより悪い状態になる。</p>
     */
    @Test
    @DisplayName("出納帳: 一覧も理論残高も仕入のみ（読み側にも口径がある）")
    void testLedgerReadPathIsPurchaseOnly() {
        for (String m : List.of("findByDate", "findByDateRange",
                                "sumByDate", "sumByDateRange",
                                "sumCashByDate", "sumCashByDateRange")) {
            String sql = sqlOf(CashLedgerEntryMapper.class, m);
            assertThat(sql)
                    .as(m + ": 仕入の絞りが消えている — 売りが出納帳に戻る")
                    .contains("EXISTS (SELECT 1 FROM slips s WHERE s.id = cle.slip_id")
                    .contains(PURCHASE_FILTER_ALIASED);
        }
        for (String m : List.of("findProductSummary", "findDailyTotals",
                "findQuantitySummary", "findProductQuantityAnalysis")) {
            String sql = sqlOf(LedgerAnalyticsMapper.class, m);
            assertThat(sql)
                    .as(m + ": 統計区が式の帯・一覧と別の口径になる")
                    .contains("EXISTS (SELECT 1 FROM slips s WHERE s.id = cle.slip_id")
                    .contains(PURCHASE_FILTER_ALIASED);
        }
    }

    /**
     * <b>名簿を書き足し忘れても守られる版。</b> 上の固定リストと違い、
     * {@code PurchaseMatrixMapper} の全 {@code @Select} を走査して
     * 「{@code cash_ledger_entries} を触るなら仕入の絞りを必ず持つ」を要求する。
     *
     * <p>⚠️ 検査対象が 0 件でも緑になる恒真を避けるため、実際に検査した本数も断言する。
     * {@code findPendingPurchasesInRange} は cash_ledger_entries を触らない
     * （「まだそこに行が無い」ことを答える窓）ので自然に対象外になる。</p>
     */
    @Test
    @DisplayName("PurchaseMatrixMapper: cash_ledger_entries を読む SQL は例外なく仕入のみ（新メソッドも自動で対象）")
    void testEveryPurchaseMatrixLedgerQueryCarriesTheScope() {
        int checked = 0;
        for (java.lang.reflect.Method m : PurchaseMatrixMapper.class.getDeclaredMethods()) {
            org.apache.ibatis.annotations.Select select =
                    m.getAnnotation(org.apache.ibatis.annotations.Select.class);
            if (select == null) continue;
            String sql = String.join(" ", select.value());
            if (!sql.contains("cash_ledger_entries")) continue;
            checked++;
            assertThat(sql)
                    .as(m.getName() + ": 出納帳を読むのに仕入の絞りが無い — 売りが仕入記録に混ざる")
                    .contains("EXISTS (SELECT 1 FROM slips s WHERE s.id = cle.slip_id")
                    .contains(PURCHASE_FILTER_ALIASED);
        }
        assertThat(checked)
                .as("検査対象が0件 = 走査が空振りしている（このテスト自体が壊れている）")
                .isGreaterThanOrEqualTo(4);
    }

    /**
     * 判定の写経を機械で禁じる。二重計上（相手が売り先）の判定は
     * {@code CashManagementService.getLedgerMisfiled} に一本化してあり、
     * この Mapper が自前で {@code is_sales_partner} を見に行き始めたら
     * 「同じ判定が2箇所にあって片方だけ直る」型に戻ったということ。
     */
    @Test
    @DisplayName("PurchaseMatrixMapper: 二重計上の判定を自前で持たない（出納帳側へ一本化）")
    void testPurchaseMatrixDoesNotDuplicateMisfiledJudgement() {
        for (java.lang.reflect.Method m : PurchaseMatrixMapper.class.getDeclaredMethods()) {
            org.apache.ibatis.annotations.Select select =
                    m.getAnnotation(org.apache.ibatis.annotations.Select.class);
            if (select == null) continue;
            assertThat(String.join(" ", select.value()))
                    .as(m.getName() + ": 売り先フラグの判定を書き写している — getLedgerMisfiled へ委譲すること")
                    .doesNotContain("is_sales_partner = ")
                    .doesNotContain("is_sales_partner=");
        }
    }

    /**
     * 仕入先別の集計。ここは<b>「それらしい嘘」を返す書き方</b>が多いので、
     * 数字が壊れる書き換えを片端から機械で止める。
     */
    @Test
    @DisplayName("PurchaseMatrixMapper: 仕入先別は customer_id で束ね、金額は明細から取る")
    void testPurchaseMatrixSupplierGroupsByCustomerId() {
        String sql = sqlOf(PurchaseMatrixMapper.class, "findSupplierSummary");
        String compact = sql.replaceAll("\\s+", "");
        assertThat(compact)
                .as("控え名で束ねると改名・名寄せで同一相手が複数行に割れる（本番実測99件）")
                .doesNotContain("GROUPBYcle.customer_name")
                .contains("GROUPBYsl.customer_id,COALESCE(c.name,sl.customer_name)");
        assertThat(compact)
                .as("INNER JOIN にすると顧客マスタ未登録の伝票が消える")
                .contains("LEFTJOINcustomerscONc.id=sl.customer_id");
        assertThat(compact)
                .as("cle.amount は伝票合計。明細 JOIN 後に足すと品目数だけ倍になる（気づけない嘘）")
                .doesNotContain("SUM(cle.amount)")
                .contains("SUM(si.amount)");
        assertThat(compact)
                .as("件数は伝票枚数と明細行数を別々に返す（出納帳の件数と食い違わせない）")
                .contains("COUNT(DISTINCTcle.slip_id)");
        assertThat(compact)
                .as("単価の分母を kg 明細に絞らないと「円/本」が「円/kg」の顔で混ざる")
                .contains("FILTER(WHERE" + com.scrapmetalrecycling.util.UnitSql.EFFECTIVE_UNIT.replaceAll("\\s+", "") + "='kg')");
        assertThat(compact)
                .as("品名 NULL を落とさないと仕入先の合計 Σ ≠ 升目の総計になる")
                .contains("si.product_nameISNOTNULL");
    }

    @Test
    @DisplayName("PurchaseMatrixMapper: 升目・内訳・ドリルダウンは全て仕入のみ")
    void testPurchaseMatrixMapperPurchaseScope() {
        for (String m : List.of("findMatrixRows", "findPaymentBreakdown", "findCellSlips",
                                "findSupplierSummary")) {
            String sql = sqlOf(PurchaseMatrixMapper.class, m);
            assertThat(sql)
                    .as(m + ": 仕入記録に販売伝票が混入する — 出納帳・統計区と口径が割れる")
                    .contains("EXISTS (SELECT 1 FROM slips s WHERE s.id = cle.slip_id")
                    .contains(PURCHASE_FILTER_ALIASED);
        }
    }

    /**
     * カバレッジカードの母数(2026-09-02改訂)。以前の {@code findCoveredDayCount} は
     * {@code cash_ledger_entries} を数える口径だったため上の3本と同じ EXISTS を持っていたが、
     * 新しい {@code findPendingPurchasesInRange} は「まだそこに行が無い」ことを答える窓
     * ({@link LedgerAnalyticsMapper#findPendingPrintedPurchases} と同型)なので、
     * cash_ledger_entries には触れない。別建てで口径を固定する。
     */
    @Test
    @DisplayName("PurchaseMatrixMapper: カバレッジの未記入窓は「印刷済み・仕入・floorはパラメータ・期間で絞る」")
    void testPurchaseMatrixPendingPurchasesScope() {
        String sql = sqlOf(PurchaseMatrixMapper.class, "findPendingPurchasesInRange");
        assertThat(sql)
                .as("印刷済みに限らないと、下書きや記帳済みまで未記入として出る")
                .contains("s.status = 'PRINTED'");
        assertThat(sql)
                .as("仕入に限らないと、売りの伝票が「未記入」として出る")
                .contains(PURCHASE_FILTER_ALIASED);
        assertThat(sql)
                .as("floor はプロパティ由来のパラメータで渡す — SQLに日付を焼き込まない"
                        + "(LedgerAnalyticsMapper.findPendingPrintedPurchases と同じ流儀)")
                .contains("GREATEST(#{floor}, #{dateFrom})")
                .doesNotContain("'2026-04-01'");
        assertThat(sql)
                .as("dateTo当日の分まで含めないと、選択期間の最終日に印刷した未記入が消える")
                .contains("#{dateTo}::date + 1");
        assertThat(sql)
                .as("cash_ledger_entries を経由すると『未記入』の定義と矛盾する")
                .doesNotContain("cash_ledger_entries");
    }

    /**
     * 逆向きの断言。<b>この2本にだけは仕入の絞りを足してはいけない。</b>
     *
     * <p>非対称なのは意図であって書き忘れではない、と機械に言わせておく箇所。</p>
     */
    @Test
    @DisplayName("出納帳: 冪等キーと後始末の入口はスコープしない（絞ると事故が増える）")
    void testLedgerRepairPathIsNotScoped() {
        assertThat(sqlOf(CashLedgerEntryMapper.class, "existsBySlipId"))
                .as("記帳の冪等キー: 絞ると売りの残骸の上にもう1本記帳でき、現金が二重に引かれる")
                .doesNotContain("slip_type");
        assertThat(sqlOf(CashLedgerEntryMapper.class, "findBySlipId"))
                .as("cancelLedgerBySlipId の入口: 絞ると残骸を出納帳から外せなくなる")
                .doesNotContain("slip_type");
    }

    /** 残骸を人へ返す窓。仕入の絞りと<b>鏡</b>になっていること（片方だけ直すと行方不明が出る） */
    @Test
    @DisplayName("出納帳: 要確認の窓は「売り」と「相手が売り先」の2種を拾う")
    void testLedgerMisfiledMirrorsTheScope() {
        String sql = sqlOf(LedgerAnalyticsMapper.class, "findMisfiled");
        assertThat(sql)
                .as("売りの残骸を拾わないと、スコープで消した行が誰の目にも触れなくなる")
                .contains("COALESCE(s.slip_type,'PURCHASE') = 'SALE'");
        assertThat(sql)
                .as("相手が売り先なのに仕入のまま記入されている行（要人手確認）")
                .contains("is_sales_partner");
        assertThat(sql)
                .as("顧客未登録の伝票を落とすと、残骸の一部が窓から消える")
                .contains("LEFT JOIN customers c");
        assertThat(sql)
                .as("版数を返さないと、前端は楽観ロックの照合を省いた訂正要求しか作れない")
                .contains("s.version AS slip_version");
    }

    /**
     * 未記入帯で先出しする窓（2026-08-22）。{@link #testLedgerMisfiledMirrorsTheScope} の
     * 「まだ記帳前」版 —— 3条件が揃っていないと、記帳前に事故を作れる伝票を見逃す。
     */
    @Test
    @DisplayName("出納帳: 未記入の先出し窓は「印刷済み・仕入・相手が売り先」の3条件で絞る")
    void testUnconfirmedSalesPartnerScopesToPrintedPurchaseSalesPartner() {
        String sql = sqlOf(LedgerAnalyticsMapper.class, "findUnconfirmedSalesPartnerPurchases");
        assertThat(sql)
                .as("記帳済み(LEDGER_CONFIRMED)まで拾うと、既に findMisfiled が扱う行と重複する")
                .contains("s.status = 'PRINTED'");
        assertThat(sql)
                .as("既に売りへ訂正済みの行まで拾うと、直す必要のない行が要確認に混ざる")
                .contains("COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE'");
        assertThat(sql)
                .as("売り先フラグを見ないと、ただの未記入(LedgerPendingList)と区別できない")
                .contains("is_sales_partner");
        assertThat(sql)
                .as("版数を返さないと、前端は楽観ロックの照合を省いた訂正要求しか作れない")
                .contains("s.version AS slip_version");
        assertThat(sql)
                .as("floor が無いと、2024-05〜2026-03 の Excel 移行データ（毎月700〜1600件・"
                        + "永久にPRINTEDのまま）が先出しに混ざり、実際の8枚が埋もれる"
                        + "（useLedgerStats.ts の pending 実装と同じ崖を流用）")
                .contains("s.printed_at >= #{floor}")
                .doesNotContain("'2026-04-01'");
    }

    /**
     * 未記入帯（印刷済み・出納帳未記入）の一覧。前端 {@code useLedgerStats.ts} が
     * {@code /slips/search} を status=PRINTED + 硬編碼 floor で代用していたのを後端化した窓。
     * floor は {@code app.cash.pending-floor-date} からパラメータで渡す —
     * <b>ここに日付を焼き込まない</b>（売り先の未記入一覧も同じ設定を使う）。
     */
    @Test
    @DisplayName("出納帳: 未記入帯の窓は「印刷済み・仕入・floor はパラメータ」で絞り、非現金だけの絞りも持つ")
    void testPendingPrintedPurchasesScope() {
        String sql = sqlOf(LedgerAnalyticsMapper.class, "findPendingPrintedPurchases");
        assertThat(sql)
                .as("印刷済みに限らないと、下書きや記帳済みまで未記入帯に混ざる")
                .contains("s.status = 'PRINTED'");
        assertThat(sql)
                .as("仕入に限らないと、売りの伝票が「未記入」として出る（売りは出納帳に載せない）")
                .contains(PURCHASE_FILTER_ALIASED);
        assertThat(sql)
                .as("floor はプロパティ由来のパラメータで渡す — SQL に日付を焼き込まない")
                .contains("s.printed_at >= #{floor}")
                .doesNotContain("'2026-04-01'");
        assertThat(sql)
                .as("nonCashOnly の絞りは COALESCE(payment_method,'CASH') 口径")
                .contains("#{nonCashOnly} = FALSE OR COALESCE(s.payment_method,'CASH') <> 'CASH'");
        assertThat(sql)
                .as("版数を返さないと、前端は楽観ロックの照合を省いた訂正要求しか作れない")
                .contains("s.version AS version");
        assertThat(sql)
                .as("Excel／Web の札は同期ログの CREATED（source=excel-vba）だけを根拠にする")
                .contains("FROM vba_sync_logs l WHERE l.slip_no = s.slip_no")
                .contains("l.status = 'CREATED'")
                .contains("l.source = 'excel-vba'")
                .contains("AS from_excel");
        assertThat(sql)
                .as("テスト伝票は未記入の催促に出さない（V123 の列注釈: 出納帳はテストを除く）")
                .contains("COALESCE(s.is_test, FALSE) = FALSE");
        assertThat(sql)
                .as("記入は取引日の分として入る — 一覧は取引日を返して、記入の前に見せる")
                .contains("s.transaction_date AS transaction_date");
    }

    /**
     * 前回売値の参照（売鉄の開単補助）。集計ではなく参照だが、口径の錨は同じ流儀で固定する。
     */
    @Test
    @DisplayName("SlipItemMapper: 前回売値参照は SALE 限定・VOID 除外・品目につき1行（DISTINCT ON + 最新順）")
    void testSalePriceReferencesScope() {
        String sql = sqlOf(SlipItemMapper.class, "findSalePriceReferences");
        assertThat(sql)
                .as("SALE に限らないと仕入単価が「前回売値」として出る")
                .contains("COALESCE(s.slip_type,'PURCHASE') = 'SALE'");
        assertThat(sql)
                .as("作廃した売値を参照させない")
                .contains("<> 'VOID'");
        assertThat(sql)
                .as("品目につき1行・最新を選ぶ（PostgreSQL の DISTINCT ON）")
                .contains("DISTINCT ON (si.product_name)")
                .contains("ORDER BY si.product_name, s.transaction_date DESC, s.id DESC");
        assertThat(sql)
                .as("V12 の規約: products への結合を持たない")
                .doesNotContain("JOIN products");
    }

    @Test
    @DisplayName("V210: 入金の側の合計は通帳の金（PAYMENT）だけ・伝票の側は手数料（FEE）も数える")
    void testPaymentSideSumsExcludeFeeRows() {
        assertThat(sqlOf(PaymentAllocationMapper.class, "sumAllocatedByPaymentId"))
                .as("入金の充当合計に振込手数料の行を混ぜると、入金の額を超えて「充てた」ことになる")
                .contains("kind = 'PAYMENT'");
        assertThat(sqlOf(PaymentMapper.class, "sumUnallocated"))
                .as("未充当（前受）の合計も通帳の金だけで数える")
                .contains("pa.kind = 'PAYMENT'");
        assertThat(sqlOf(PaymentAllocationMapper.class, "sumAllocatedByShipmentId"))
                .as("伝票（出荷）の側は手数料で締めた分も払われた額に入れる（組が入金済で錠になる）")
                .doesNotContain("kind");
        assertThat(com.scrapmetalrecycling.service.SalesInspectionService.ALLOCATION_SQL)
                .as("売鉄記録の未充当（unapplied）も入金の側の口径")
                .contains("x.kind = 'PAYMENT'");
    }
}
