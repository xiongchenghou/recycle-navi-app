package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.metadata.IPage;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.CashLedgerEntryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import com.scrapmetalrecycling.mapper.SlipItemMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.mapper.SlipNoReservationMapper;
import com.scrapmetalrecycling.mapper.VbaSyncLogMapper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

/**
 * 取引履歴の取引区分フィルタ（F8-E）。
 *
 * <p>守っているのは 1 点 — <b>「仕入」で絞ったときに古い伝票を落とさないこと</b>。
 * slip_type は V3 で後付けした列で、DEFAULT は既存行に回らなかったため 2026-07 以前の
 * 伝票は NULL のまま。素直に {@code eq(slip_type,'PURCHASE')} と書くと、その全部が
 * 「仕入」フィルタから消える（本番で 3 万枚超）。全システムが
 * {@code COALESCE(slip_type,'PURCHASE')} で読んでいるので、ここも同じ口径にする。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("SlipService: 取引履歴の取引区分フィルタ（F8-E）")
class SlipServiceSearchFilterTest {
    @Mock private com.scrapmetalrecycling.mapper.CashClosingRepository cashClosingRepository;

    @Mock private SlipMapper slipMapper;
    @Mock private SlipItemMapper slipItemMapper;
    @Mock private ProductMapper productMapper;
    @Mock private NotificationService notificationService;
    @Mock private CustomerMapper customerMapper;
    @Mock private CashLedgerEntryMapper cashLedgerEntryMapper;
    @Mock private SlipAuditService slipAuditService;
    @Mock private CashManagementService cashManagementService;
    @Mock private InventoryService inventoryService;
    @Mock private VbaSyncLogMapper vbaSyncLogMapper;
    @Mock private SlipNoReservationMapper slipNoReservationMapper;
    @Mock private com.scrapmetalrecycling.mapper.PurchasePayableMapper purchasePayableMapper;

    @InjectMocks private SlipService slipService;

    @BeforeAll
    static void initTableInfo() {
        // LambdaQueryWrapper の SQL 化にはエンティティの TableInfo キャッシュが要る
        TableInfoHelper.initTableInfo(
                new MapperBuilderAssistant(new MybatisConfiguration(), ""), Slip.class);
        // 名前検索は顧客表の LambdaQueryWrapper も組む（Q6 で customer_id 反査を足した）
        TableInfoHelper.initTableInfo(
                new MapperBuilderAssistant(new MybatisConfiguration(), ""), com.scrapmetalrecycling.entity.Customer.class);
    }

    private static final LocalDateTime FROM = LocalDateTime.of(2026, 8, 1, 0, 0);
    private static final LocalDateTime TO = LocalDateTime.of(2026, 8, 5, 0, 0);

    /** searchPaged を1回呼び、mapper に渡った wrapper の SQL を返す */
    @SuppressWarnings("unchecked")
    private String sqlFor(String slipType) {
        IPage<Slip> empty = new Page<>(1, 20);
        empty.setRecords(List.of());
        when(slipMapper.selectPage(any(), any())).thenReturn(empty);

        slipService.searchPaged(null, null, null, null, slipType, null, null, null, FROM, TO, 1, 20, null, null);

        // 1 テスト内で複数回呼ぶケースがあるので、最後の呼び出しを見る
        ArgumentCaptor<LambdaQueryWrapper<Slip>> captor = ArgumentCaptor.forClass(LambdaQueryWrapper.class);
        org.mockito.Mockito.verify(slipMapper, org.mockito.Mockito.atLeastOnce())
                .selectPage(any(), captor.capture());
        List<LambdaQueryWrapper<Slip>> all = captor.getAllValues();
        return all.get(all.size() - 1).getTargetSql();
    }

    @Test
    @DisplayName("仕入で絞っても slip_type が NULL の旧伝票を落とさない")
    void purchaseFilterKeepsLegacyNullRows() {
        String sql = sqlFor("PURCHASE");

        assertThat(sql).contains("slip_type");
        assertThat(sql)
                .as("NULL 許容を書き忘れると 2026-07 以前の伝票が丸ごと消える")
                .containsIgnoringCase("slip_type IS NULL");
    }

    @Test
    @DisplayName("売鉄で絞るときは NULL を含めない（旧伝票は仕入だから）")
    void saleFilterIsStrict() {
        String sql = sqlFor("SALE");

        assertThat(sql).contains("slip_type");
        assertThat(sql).doesNotContainIgnoringCase("slip_type IS NULL");
    }

    @Test
    @DisplayName("未指定なら取引区分の条件を一切付けない（従来どおり両方出る）")
    void noFilterAddsNoCondition() {
        assertThat(sqlFor(null)).doesNotContain("slip_type");
        assertThat(sqlFor("")).doesNotContain("slip_type");
        assertThat(sqlFor("   ")).doesNotContain("slip_type");
    }

    @Test
    @DisplayName("取引区分で絞っても作廃(VOID)は除外しない — 取引履歴は作廃も見せる画面")
    void voidRowsAreStillIncluded() {
        assertThat(sqlFor("SALE")).doesNotContain("VOID");
    }

    // ====================================================================
    // 今日の名前で昨日の伝票に届く（大王裁定 2026-09-16 Q6。車号側は裁定 189〔仮番〕で覆した）
    //
    // 伝票の顧客名は開単時の控え。改名の後に今日の名前で探すと、控えが旧名のままの
    // 伝票は LIKE で当たらない。顧客表（現名・旧識別子）で引けた顧客 id の伝票も拾い、
    // 控えが検索語と違う行には印（matchedViaCustomer）を立てる。車号は伝票の番号だけ。
    // ====================================================================

    @SuppressWarnings("unchecked")
    private LambdaQueryWrapper<Slip> wrapperFor(String customerName, String plateNo) {
        IPage<Slip> empty = new Page<>(1, 20);
        empty.setRecords(List.of());
        when(slipMapper.selectPage(any(), any())).thenReturn(empty);

        slipService.searchPaged(customerName, plateNo, null, null, null, null, null, null, FROM, TO, 1, 20, null, null);

        ArgumentCaptor<LambdaQueryWrapper<Slip>> captor = ArgumentCaptor.forClass(LambdaQueryWrapper.class);
        org.mockito.Mockito.verify(slipMapper, org.mockito.Mockito.atLeastOnce())
                .selectPage(any(), captor.capture());
        List<LambdaQueryWrapper<Slip>> all = captor.getAllValues();
        return all.get(all.size() - 1);
    }

    @Test
    @DisplayName("名前検索: 現名・旧名で引けた顧客 id の伝票も拾う（控えが旧名のままでも今日の名前で届く）")
    void nameSearchReachesSlipsByResolvedCustomerId() {
        when(customerMapper.findLiveCustomerIdsByNameOrFormerName(List.of("%鈴木%"))).thenReturn(List.of(4711L));

        LambdaQueryWrapper<Slip> w = wrapperFor("鈴木", null);

        assertThat(w.getTargetSql()).contains("customer_id IN");
        assertThat(w.getParamNameValuePairs().values()).contains(4711L);
    }

    @Test
    @DisplayName("🔴 車号検索は伝票に書かれた車号だけ・同じ客の別の車号へ広げない（大王 2026-11-04「查谁你就出谁」）")
    void plateSearchMatchesOnlyThePlateOnTheSlip() {
        LambdaQueryWrapper<Slip> w = wrapperFor(null, "15");

        assertThat(w.getTargetSql()).contains("plate_no =").doesNotContain("customer_id IN");
        assertThat(w.getParamNameValuePairs().values()).contains("15");
    }

    @Test
    @DisplayName("顧客が引けなければ従来どおり控えだけで探す（空の IN を組まない）")
    void noResolvedCustomerKeepsSnapshotOnlyCondition() {
        LambdaQueryWrapper<Slip> w = wrapperFor("鈴木", "15");

        assertThat(w.getTargetSql()).contains("plate_no =").doesNotContain("customer_id IN");
    }

    @Test
    @SuppressWarnings("unchecked")
    @DisplayName("名前で顧客 id 経由でだけ当たった行（控えが検索語と違う）に matchedViaCustomer を立てる")
    void rowsMatchedOnlyViaCustomerAreFlagged() {
        when(customerMapper.findLiveCustomerIdsByNameOrFormerName(List.of("%新姓%"))).thenReturn(List.of(4711L));
        Slip bySnapshot = Slip.builder().id(1L).slipNo(100187).customerId(4711L).plateNo("15")
                .customerName("新姓 花子").transactionDate(FROM).build();
        Slip byCustomer = Slip.builder().id(2L).slipNo(100042).customerId(4711L).plateNo("12")
                .customerName("旧姓 花子").transactionDate(FROM).build();
        IPage<Slip> page = new Page<>(1, 20);
        page.setRecords(List.of(bySnapshot, byCustomer));
        when(slipMapper.selectPage(any(), any())).thenReturn(page);

        java.util.Map<String, Object> result = slipService.searchPaged(
                "新姓", null, null, null, null, null, null, null, FROM, TO, 1, 20, null, null);

        List<com.scrapmetalrecycling.dto.SlipDTO> list =
                (List<com.scrapmetalrecycling.dto.SlipDTO>) result.get("list");
        assertThat(list.get(0).getMatchedViaCustomer()).isNull();     // 控えに名前がある行
        assertThat(list.get(1).getMatchedViaCustomer()).isTrue();     // 控えは旧姓、顧客 id で届いた行
    }

    @Test
    @SuppressWarnings("unchecked")
    @DisplayName("空白違いは控えに当たった扱い（顧客 id 経由の印を立てない）。裁定 189〔仮番〕")
    void spacingVariantOfSnapshotIsNotFlagged() {
        when(customerMapper.findLiveCustomerIdsByNameOrFormerName(any())).thenReturn(List.of(4711L));
        Slip spaced = Slip.builder().id(1L).slipNo(100187).customerId(4711L).plateNo("15")
                .customerName("新姓 花子").transactionDate(FROM).build();
        IPage<Slip> page = new Page<>(1, 20);
        page.setRecords(List.of(spaced));
        when(slipMapper.selectPage(any(), any())).thenReturn(page);

        java.util.Map<String, Object> result = slipService.searchPaged(
                "新姓花子", null, null, null, null, null, null, null, FROM, TO, 1, 20, null, null);

        List<com.scrapmetalrecycling.dto.SlipDTO> list =
                (List<com.scrapmetalrecycling.dto.SlipDTO>) result.get("list");
        assertThat(list.get(0).getMatchedViaCustomer()).isNull();
    }

    // ====================================================================
    // 支払方法フィルタ
    // ====================================================================

    /** paymentMethod だけを変えて searchPaged を呼び、生成 SQL を返す */
    @SuppressWarnings("unchecked")
    private String sqlForPaymentMethod(String paymentMethod) {
        IPage<Slip> empty = new Page<>(1, 20);
        empty.setRecords(List.of());
        when(slipMapper.selectPage(any(), any())).thenReturn(empty);

        slipService.searchPaged(null, null, null, null, null, paymentMethod,
                null, null, FROM, TO, 1, 20, null, null);

        ArgumentCaptor<LambdaQueryWrapper<Slip>> captor = ArgumentCaptor.forClass(LambdaQueryWrapper.class);
        org.mockito.Mockito.verify(slipMapper, org.mockito.Mockito.atLeastOnce())
                .selectPage(any(), captor.capture());
        List<LambdaQueryWrapper<Slip>> all = captor.getAllValues();
        return all.get(all.size() - 1).getTargetSql();
    }

    @Test
    @DisplayName("支払方法で絞れる — 口径は COALESCE(payment_method,'CASH')（V7 の後付け列で NULL の旧伝票を落とさない）")
    void paymentMethodFilterUsesCoalesce() {
        for (String pm : List.of("CASH", "MONTHLY", "TRANSFER")) {
            String sql = sqlForPaymentMethod(pm);
            assertThat(sql)
                    .as("%s で絞ったときの述語が COALESCE 口径でない", pm)
                    .contains("COALESCE(payment_method,'CASH')");
        }
    }

    @Test
    @DisplayName("支払方法が未指定なら条件を一切付けない（従来どおり全部出る）")
    void noPaymentMethodAddsNoCondition() {
        assertThat(sqlForPaymentMethod(null)).doesNotContain("payment_method");
        assertThat(sqlForPaymentMethod("")).doesNotContain("payment_method");
    }

    @Test
    @DisplayName("白名单外の支払方法は 400（IllegalArgumentException）— SQL には決して届かない")
    void invalidPaymentMethodRejected() {
        assertThatThrownBy(() -> slipService.searchPaged(null, null, null, null, null, "BITCOIN",
                null, null, FROM, TO, 1, 20, null, null))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("paymentMethod");
        org.mockito.Mockito.verify(slipMapper, org.mockito.Mockito.never()).selectPage(any(), any());
    }

    @Test
    @DisplayName("受け取った支払方法の文字列を SQL に連結しない（{0} バインドのみ）")
    void paymentMethodIsNeverConcatenatedIntoSql() {
        // 白名单で先に弾かれるので不正文字列は届かないが、合法値でも
        // リテラル連結ではなくバインド変数であることを固定しておく
        String sql = sqlForPaymentMethod("MONTHLY");
        assertThat(sql).doesNotContain("'MONTHLY'");
    }

    // ====================================================================
    // 並び替え（サーバ側）
    //
    // ページングはサーバ側なので、並び替えもサーバ側でなければ意味が変わる。
    // 取得後にクライアントで並べ替えると「切片の並び替え」になり、
    // 全期間 35,945 件・金額降順の先頭が ¥127,912 になっていた（実際の最大は ¥314,996,500）。
    // ====================================================================

    /** 並び順だけを変えて searchPaged を呼び、生成 SQL を返す */
    @SuppressWarnings("unchecked")
    private String sqlForSort(String sortBy, String sortDir) {
        IPage<Slip> empty = new Page<>(1, 20);
        empty.setRecords(List.of());
        when(slipMapper.selectPage(any(), any())).thenReturn(empty);

        slipService.searchPaged(null, null, null, null, null, null, null, null, FROM, TO, 1, 20, sortBy, sortDir);

        ArgumentCaptor<LambdaQueryWrapper<Slip>> captor = ArgumentCaptor.forClass(LambdaQueryWrapper.class);
        org.mockito.Mockito.verify(slipMapper, org.mockito.Mockito.atLeastOnce())
                .selectPage(any(), captor.capture());
        List<LambdaQueryWrapper<Slip>> all = captor.getAllValues();
        return all.get(all.size() - 1).getTargetSql();
    }

    @Test
    @DisplayName("ホワイトリストの各列で、指定どおりの ORDER BY が出る")
    void eachSortableColumnMapsToItsColumn() {
        assertThat(sqlForSort("slipNo", "desc")).containsIgnoringCase("slip_no DESC");
        assertThat(sqlForSort("plateNo", "asc")).containsIgnoringCase("plate_no ASC");
        assertThat(sqlForSort("customerName", "asc")).containsIgnoringCase("customer_name ASC");
        assertThat(sqlForSort("slipType", "asc")).containsIgnoringCase("slip_type ASC");
        assertThat(sqlForSort("operatorName", "asc")).containsIgnoringCase("operator_name ASC");
        assertThat(sqlForSort("totalAmount", "desc")).containsIgnoringCase("total_amount DESC");
        assertThat(sqlForSort("status", "asc")).containsIgnoringCase("status ASC");
        assertThat(sqlForSort("transactionDate", "desc")).containsIgnoringCase("transaction_date DESC");
    }

    @Test
    @DisplayName("方向は sortDir で決まる（同じ列で asc/desc が入れ替わる）")
    void directionFollowsSortDir() {
        assertThat(sqlForSort("totalAmount", "asc")).containsIgnoringCase("total_amount ASC");
        assertThat(sqlForSort("totalAmount", "desc")).containsIgnoringCase("total_amount DESC");
        // 大文字小文字を問わない（画面が ASC を送っても効く）
        assertThat(sqlForSort("totalAmount", "ASC")).containsIgnoringCase("total_amount ASC");
    }

    @Test
    @DisplayName("未知の列・未指定は既定（取引日時 降順）へ落ちる — 旧い画面から呼ばれても壊れない")
    void unknownSortFallsBackToDefault() {
        // 例外にしない。落ちる先は変更前と同じ既定
        assertThat(sqlForSort(null, null)).containsIgnoringCase("transaction_date DESC");
        assertThat(sqlForSort("customerSeq", "asc")).containsIgnoringCase("transaction_date DESC");
        assertThat(sqlForSort("customerCategory", "asc")).containsIgnoringCase("transaction_date DESC");
        assertThat(sqlForSort("'; DROP TABLE slips; --", "desc")).containsIgnoringCase("transaction_date DESC");
    }

    @Test
    @DisplayName("未知の列は方向も既定へ戻す（未知 + asc を「日時の昇順」にしない）")
    void unknownSortIgnoresDirectionToo() {
        // 知らない列に対して方向だけ効かせると、頼まれていない並びを返すことになる
        assertThat(sqlForSort("customerSeq", "asc")).containsIgnoringCase("transaction_date DESC");
        assertThat(sqlForSort("customerCategory", "asc")).containsIgnoringCase("transaction_date DESC");
    }

    @Test
    @DisplayName("日時は正規の入口なので昇順にできる（未知値のフォールバックと混ぜない）")
    void transactionDateIsExplicitlySortable() {
        assertThat(sqlForSort("transactionDate", "asc")).containsIgnoringCase("transaction_date ASC");
        assertThat(sqlForSort("transactionDate", "desc")).containsIgnoringCase("transaction_date DESC");
    }

    @Test
    @DisplayName("⚠️ どの並びでも id のタイブレーカが最後に付く — 無いとページ跨ぎで重複する")
    void everySortHasDeterministicTiebreaker() {
        // 「状態」は 4 種類程度しかない = 同値が数万件。OFFSET ページングは
        // 同値の並びを保証しないので、第2キーが無いと同じ伝票が2ページに出る／どこにも出ない
        for (String key : List.of("status", "slipType", "totalAmount", "customerName", "transactionDate")) {
            String sql = sqlForSort(key, "desc");
            assertThat(sql)
                    .as("並び %s にタイブレーカが無いとページが揺れる", key)
                    .containsIgnoringCase("id DESC");
        }
    }

    @Test
    @DisplayName("受け取った文字列を SQL に連結していない（注入の余地が無い）")
    void sortByIsNeverConcatenatedIntoSql() {
        String sql = sqlForSort("total_amount; DROP TABLE slips", "desc");
        assertThat(sql).doesNotContain("DROP");
    }
    @Test
    @DisplayName("完了は印刷済・記帳済のIN条件をページング前に適用し、総件数と2ページ目を保つ")
    @SuppressWarnings("unchecked")
    void completedFilterUsesBothRealStatusesBeforePagination() {
        IPage<Slip> resultPage = new Page<>(2, 20, 41);
        resultPage.setRecords(List.of());
        when(slipMapper.selectPage(any(), any())).thenReturn(resultPage);
        var result = slipService.searchPaged(null, null, null, " COMPLETED ", null, null,
                null, null, FROM, TO, 2, 20, null, null);
        ArgumentCaptor<LambdaQueryWrapper<Slip>> query = ArgumentCaptor.forClass(LambdaQueryWrapper.class);
        ArgumentCaptor<Page<Slip>> page = ArgumentCaptor.forClass(Page.class);
        org.mockito.Mockito.verify(slipMapper).selectPage(page.capture(), query.capture());
        String sql = query.getValue().getTargetSql();
        assertThat(sql).contains("status IN (?,?)");
        assertThat(query.getValue().getParamNameValuePairs().values())
                .contains("PRINTED", "LEDGER_CONFIRMED", FROM, TO)
                .doesNotContain("SAVED", "VOID", "COMPLETED");
        assertThat(sql).doesNotContain("SAVED", "VOID", "COMPLETED", "printed_at");
        assertThat(sql).contains("transaction_date >=", "transaction_date <", "ORDER BY transaction_date DESC,id DESC");
        assertThat(page.getValue().getCurrent()).isEqualTo(2);
        assertThat(page.getValue().getSize()).isEqualTo(20);
        assertThat(result.get("total")).isEqualTo(41L);
        assertThat(result.get("totalPages")).isEqualTo(3L);
    }

}
