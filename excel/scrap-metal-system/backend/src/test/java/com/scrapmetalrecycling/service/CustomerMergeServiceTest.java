package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.CustomerMergeDTO.MergePreviewDTO;
import com.scrapmetalrecycling.dto.CustomerMergeDTO.MergeResultDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.CustomerFormerIdentity;
import com.scrapmetalrecycling.entity.CustomerMerge;
import com.scrapmetalrecycling.entity.CustomerPrepaidBalance;
import com.scrapmetalrecycling.mapper.CustomerFormerIdentityMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.CustomerMergeMapper;
import com.scrapmetalrecycling.mapper.CustomerPrepaidBalanceMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InOrder;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 顧客統合ウィザードのテスト（F4 Part3）
 *
 * 最重要の不変条件:
 *   - 付け替えるのは id 参照だけ。伝票等のスナップショット列（*_name）は変わらない
 *   - 前払残高は金銭なので「足して消す」（付け替えではない）
 *   - 取消は無い → 理由必須・二重統合は拒否
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("CustomerMergeService 顧客統合（F4）")
class CustomerMergeServiceTest {

    @Mock private CustomerMapper customerMapper;
    @Mock private CustomerMergeMapper mergeMapper;
    @Mock private CustomerFormerIdentityMapper formerIdentityMapper;
    @Mock private CustomerPrepaidBalanceMapper prepaidBalanceMapper;

    @InjectMocks private CustomerMergeService service;

    private Customer source;
    private Customer target;

    private Customer customer(Long id, String name, String plateNo, String region) {
        return Customer.builder()
                .id(id).name(name).plateNo(plateNo).region(region)
                .totalTransactions(10).totalAmount(new BigDecimal("500000"))
                .lastTransactionAt(LocalDateTime.of(2026, 6, 1, 10, 0))
                .build();
    }

    @BeforeEach
    void setUp() {
        source = customer(1L, "田中商店", "1234", "北区");
        target = customer(2L, "田中商事", "5678", "北区");
        when(customerMapper.selectById(1L)).thenReturn(source);
        when(customerMapper.selectById(2L)).thenReturn(target);
    }

    private MergeResultDTO doMerge() {
        return service.merge(2L, 1L, "同一業者の車号違い重複", "田中");
    }

    private CustomerMerge capturedMergeLog() {
        ArgumentCaptor<CustomerMerge> captor = ArgumentCaptor.forClass(CustomerMerge.class);
        verify(mergeMapper).insert(captor.capture());
        return captor.getValue();
    }

    /** UpdateWrapper 経由の更新（統計カウンターのゼロ化）で組み立てられた SET 句 */
    @SuppressWarnings("unchecked")
    private String capturedUpdateWrapperSetClause() {
        ArgumentCaptor<com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<Customer>>
                captor = ArgumentCaptor.forClass(
                        com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper.class);
        verify(customerMapper).update(eq(null), captor.capture());
        return captor.getValue().getSqlSet();
    }

    // ================================================================
    // プレビュー
    // ================================================================

    @Nested
    @DisplayName("統合プレビュー")
    class Preview {

        @Test
        @DisplayName("左右の顧客情報を並べて返す")
        void returnsBothSides() {
            when(mergeMapper.countOpenPayables(1L)).thenReturn(3);
            when(mergeMapper.countOpenPayables(2L)).thenReturn(0);
            when(prepaidBalanceMapper.selectById(1L)).thenReturn(
                    CustomerPrepaidBalance.builder().customerId(1L).balance(new BigDecimal("12000")).build());

            MergePreviewDTO preview = service.preview(2L, 1L);

            assertThat(preview.getSource().getId()).isEqualTo(1L);
            assertThat(preview.getSource().getName()).isEqualTo("田中商店");
            assertThat(preview.getSource().getPlateNo()).isEqualTo("1234");
            assertThat(preview.getSource().getSlipCount()).isEqualTo(10);
            assertThat(preview.getSource().getTotalAmount()).isEqualByComparingTo("500000");
            assertThat(preview.getSource().getPrepaidBalance()).isEqualByComparingTo("12000");
            assertThat(preview.getTarget().getId()).isEqualTo(2L);
            assertThat(preview.getTarget().getPrepaidBalance()).isEqualByComparingTo("0");
        }

        @Test
        @DisplayName("openPayables は未払い買掛金の『件数』（金額ではない）")
        void openPayablesIsACount() {
            when(mergeMapper.countOpenPayables(1L)).thenReturn(3);
            when(mergeMapper.countOpenPayables(2L)).thenReturn(7);

            MergePreviewDTO preview = service.preview(2L, 1L);

            assertThat(preview.getSource().getOpenPayables()).isEqualTo(3);
            assertThat(preview.getTarget().getOpenPayables()).isEqualTo(7);
        }

        @Test
        @DisplayName("支払条件が食い違う場合は警告し、統合先の値が残ることを明示する")
        void warnsOnPaymentTermConflict() {
            source.setDefaultPaymentMethod("MONTHLY");
            source.setClosingDay(20);
            target.setDefaultPaymentMethod("CASH");
            target.setClosingDay(31);

            MergePreviewDTO preview = service.preview(2L, 1L);

            assertThat(preview.getConflicts())
                    .anySatisfy(c -> assertThat(c).contains("既定支払方法").contains("統合先の値が残ります"))
                    .anySatisfy(c -> assertThat(c).contains("締日").contains("統合先の値が残ります"));
        }

        @Test
        @DisplayName("統合元に未払い買掛金・前払残高があれば警告する")
        void warnsOnMoneyCarriedOver() {
            when(mergeMapper.countOpenPayables(1L)).thenReturn(2);
            when(prepaidBalanceMapper.selectById(1L)).thenReturn(
                    CustomerPrepaidBalance.builder().customerId(1L).balance(new BigDecimal("8000")).build());

            MergePreviewDTO preview = service.preview(2L, 1L);

            assertThat(preview.getConflicts())
                    .anySatisfy(c -> assertThat(c).contains("未払いの買掛金").contains("2件"))
                    .anySatisfy(c -> assertThat(c).contains("前払残高").contains("合算"));
        }

        @Test
        @DisplayName("自分自身とのプレビューは拒否する")
        void selfPreviewRejected() {
            assertThatThrownBy(() -> service.preview(1L, 1L))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("同じ顧客");
        }

        @Test
        @DisplayName("存在しない顧客は 404")
        void missingCustomerRejected() {
            when(customerMapper.selectById(404L)).thenReturn(null);
            assertThatThrownBy(() -> service.preview(2L, 404L))
                    .isInstanceOf(ResourceNotFoundException.class);
        }
    }

    // ================================================================
    // 統合の実行
    // ================================================================

    @Nested
    @DisplayName("統合の実行")
    class Merge {

        @Test
        @DisplayName("参照を持つ全テーブルを統合先へ付け替える")
        void repointsEveryReferencingTable() {
            when(mergeMapper.repointSlips(1L, 2L)).thenReturn(42);
            when(mergeMapper.repointPurchasePayables(1L, 2L)).thenReturn(3);

            MergeResultDTO result = doMerge();

            verify(mergeMapper).repointSlips(1L, 2L);
            // 多人多車（V160）: 名義だけ移って来店者が統合元に取り残されると、統合した客の車が数えから消える
            verify(mergeMapper).repointSlipVisitors(1L, 2L);
            verify(mergeMapper).repointPurchasePayables(1L, 2L);
            verify(mergeMapper).repointPurchasePayments(1L, 2L);
            verify(mergeMapper).repointInvoices(1L, 2L);
            verify(mergeMapper).repointShipments(1L, 2L);
            verify(mergeMapper).repointCustomerEvents(1L, 2L);
            verify(mergeMapper).repointCustomerBillingRules(1L, 2L);
            verify(mergeMapper).repointPayments(1L, 2L);
            verify(mergeMapper).repointCollectionLogs(1L, 2L);
            verify(mergeMapper).repointExcelBuyerAliases(1L, 2L);

            assertThat(result.getMovedCounts())
                    .containsEntry("slips", 42)
                    .containsEntry("purchase_payables", 3)
                    .containsKeys("purchase_payments", "invoices", "shipments",
                            "customer_events", "customer_billing_rules",
                            "payments", "collection_logs", "customer_prepaid_balances");
        }

        @Test
        @DisplayName("前払残高は統合先に合算され、統合元の行は消える（金銭）")
        void mergesPrepaidBalance() {
            when(prepaidBalanceMapper.selectForUpdate(1L)).thenReturn(
                    CustomerPrepaidBalance.builder().customerId(1L).balance(new BigDecimal("15000")).build());

            MergeResultDTO result = doMerge();

            verify(prepaidBalanceMapper).applyDelta(2L, new BigDecimal("15000"));
            verify(prepaidBalanceMapper).deleteById(1L);
            assertThat(result.getMergedPrepaidBalance()).isEqualByComparingTo("15000");
            assertThat(result.getMovedCounts()).containsEntry("customer_prepaid_balances", 1);
        }

        @Test
        @DisplayName("前払残高が無ければ足し込みは起きない")
        void noPrepaidNoDelta() {
            when(prepaidBalanceMapper.selectForUpdate(1L)).thenReturn(null);

            MergeResultDTO result = doMerge();

            verify(prepaidBalanceMapper, never()).applyDelta(any(), any());
            assertThat(result.getMergedPrepaidBalance()).isEqualByComparingTo("0");
        }

        @Test
        @DisplayName("残高0の行が残っていても統合元から消す")
        void zeroBalanceRowRemoved() {
            when(prepaidBalanceMapper.selectForUpdate(1L)).thenReturn(
                    CustomerPrepaidBalance.builder().customerId(1L).balance(BigDecimal.ZERO).build());

            doMerge();

            verify(prepaidBalanceMapper).deleteById(1L);
            verify(prepaidBalanceMapper, never()).applyDelta(any(), any());
        }

        @Test
        @DisplayName("統合先のキャッシュ統計を既存の同期処理で再計算する")
        void recomputesTargetStats() {
            doMerge();
            verify(customerMapper).syncAllTransactionStats();
            // 成立伝票の無い統合先は sync が届かない。基線へ戻す処理も通す
            verify(customerMapper).resetCustomersWithoutSettledSlipsToBaseline();
        }

        @Test
        @DisplayName("旧名・旧車号を統合先へ引き継ぐ")
        void recordsFormerIdentity() {
            MergeResultDTO result = doMerge();

            ArgumentCaptor<CustomerFormerIdentity> captor =
                    ArgumentCaptor.forClass(CustomerFormerIdentity.class);
            verify(formerIdentityMapper).insert(captor.capture());
            CustomerFormerIdentity fi = captor.getValue();
            assertThat(fi.getCustomerId()).isEqualTo(2L);        // 統合先に紐づく
            assertThat(fi.getFormerName()).isEqualTo("田中商店");
            assertThat(fi.getFormerPlateNo()).isEqualTo("1234");
            assertThat(fi.getFormerRegion()).isEqualTo("北区");
            assertThat(fi.getSourceCustomerId()).isEqualTo(1L);
            assertThat(result.getFormerIdentities()).containsExactly("田中商店", "1234");
        }

        @Test
        @DisplayName("統合元には印を付けるだけで削除しない（監査のため行を保全）")
        void sourceIsFlaggedNotDeleted() {
            doMerge();

            ArgumentCaptor<Customer> captor = ArgumentCaptor.forClass(Customer.class);
            verify(customerMapper).updateById(captor.capture());
            assertThat(captor.getValue().getId()).isEqualTo(1L);
            assertThat(captor.getValue().getMergedIntoCustomerId()).isEqualTo(2L);
            assertThat(captor.getValue().getMergedAt()).isNotNull();
            verify(customerMapper, never()).deleteById(any(Long.class));
        }

        @Test
        @DisplayName("統合ログに理由・操作者・統合元スナップショット・移動件数が残る")
        void writesAuditLog() {
            when(mergeMapper.repointSlips(1L, 2L)).thenReturn(42);

            MergeResultDTO result = doMerge();

            CustomerMerge log = capturedMergeLog();
            assertThat(log.getSourceCustomerId()).isEqualTo(1L);
            assertThat(log.getTargetCustomerId()).isEqualTo(2L);
            assertThat(log.getReason()).isEqualTo("同一業者の車号違い重複");
            assertThat(log.getOperatorName()).isEqualTo("田中");
            assertThat(log.getSourceSnapshotJson()).contains("田中商店").contains("1234");
            assertThat(log.getMovedCountsJson()).contains("\"slips\":42");
            assertThat(result.getSourceCustomerId()).isEqualTo(1L);
            assertThat(result.getTargetCustomerId()).isEqualTo(2L);
        }

        @Test
        @DisplayName("両方の顧客行を id 昇順でロックする（デッドロック回避）")
        void locksBothRowsInAscendingIdOrder() {
            doMerge();   // target=2, source=1 → ロック順は 1, 2

            InOrder order = inOrder(customerMapper);
            order.verify(customerMapper).selectByIdForUpdate(1L);
            order.verify(customerMapper).selectByIdForUpdate(2L);
        }

        @Test
        @DisplayName("逆向き（統合先のIDが小さい）でもロック順は id 昇順のまま")
        void lockOrderIsIndependentOfMergeDirection() {
            service.merge(1L, 2L, "逆方向の統合", "田中");

            InOrder order = inOrder(customerMapper);
            order.verify(customerMapper).selectByIdForUpdate(1L);
            order.verify(customerMapper).selectByIdForUpdate(2L);
        }

        @Test
        @DisplayName("旧識別子も統合先へ付け替える（連鎖統合で取り残さない）")
        void repointsFormerIdentities() {
            when(mergeMapper.repointCustomerFormerIdentities(1L, 2L)).thenReturn(2);

            MergeResultDTO result = doMerge();

            verify(mergeMapper).repointCustomerFormerIdentities(1L, 2L);
            assertThat(result.getMovedCounts()).containsEntry("customer_former_identities", 2);
        }

        @Test
        @DisplayName("法定の控え（本人確認記録・署名・預かり証件）も統合先へ付け替え、件数を返す（変異検証 2026-11-18）")
        void legalRecordsFollowTheSurvivor() {
            // 付け替えないと、台帳・署名別冊・預かった証件が「統合済みで検索に出ない側」へ取り残される
            when(mergeMapper.repointSlipLegalLedger(1L, 2L)).thenReturn(5);
            when(mergeMapper.repointCounterSignatures(1L, 2L)).thenReturn(4);
            when(mergeMapper.repointCustomerIdDocumentIntake(1L, 2L)).thenReturn(3);

            MergeResultDTO result = doMerge();

            verify(mergeMapper).repointSlipLegalLedger(1L, 2L);
            verify(mergeMapper).repointCounterSignatures(1L, 2L);
            verify(mergeMapper).repointCustomerIdDocumentIntake(1L, 2L);
            assertThat(result.getMovedCounts())
                    .containsEntry("slip_legal_ledger", 5)
                    .containsEntry("counter_signatures", 4)
                    .containsEntry("customer_id_document_intake", 3);
        }

        @Test
        @DisplayName("統合理由は前後の空白を落として残す（取消不可の記録なので、後で読む人が見る形で）")
        void reasonIsStoredTrimmed() {
            service.merge(2L, 1L, "  同一業者の重複  ", "田中");
            assertThat(capturedMergeLog().getReason()).isEqualTo("同一業者の重複");
        }
    }

    // ================================================================
    // 連鎖統合（A→B→C）
    // ================================================================

    @Nested
    @DisplayName("連鎖統合で旧識別子が迷子にならない")
    class ChainedMerge {

        @Test
        @DisplayName("A→B のあと B→C すると、A の旧識別子は C に付け替えられる")
        void formerIdentitiesFollowTheChain() {
            // 1回目: A(1) → B(2)
            service.merge(2L, 1L, "1回目の統合", "田中");
            verify(formerIdentityMapper).insert(any(CustomerFormerIdentity.class));

            // 2回目: B(2) → C(3)。このとき customer_id=2 の旧識別子（A由来）が
            // 3 へ引き継がれなければ、A の旧車号は「統合先が現役でない」として
            // 検索から落ち、データが C にあるのに引けなくなる。
            Customer c = customer(3L, "田中グループ", "9999", "北区");
            when(customerMapper.selectById(3L)).thenReturn(c);
            source.setMergedIntoCustomerId(null);   // B は現役（A の統合先になっただけ）

            service.merge(3L, 2L, "2回目の統合", "田中");

            verify(mergeMapper).repointCustomerFormerIdentities(2L, 3L);
        }
    }

    // ================================================================
    // ロック順（デッドロック回避）
    // ================================================================

    @Nested
    @DisplayName("金銭系の行ロック順")
    class LockOrdering {

        @Test
        @DisplayName("前払残高は買掛金の付け替えより先にロックする（PayableService と同じ順序）")
        void prepaidIsLockedBeforePayables() {
            // PayableService.recordPayment は【前払 → 買掛金】の順でロックを取る。
            // 統合側が買掛金を先に押さえると、両者が互いのロックを待って詰まる。
            doMerge();

            InOrder order = inOrder(prepaidBalanceMapper, mergeMapper);
            order.verify(prepaidBalanceMapper).selectForUpdate(1L);
            order.verify(mergeMapper).repointPurchasePayables(1L, 2L);
        }

        @Test
        @DisplayName("顧客行のロックは前払行より先（customers → prepaid → payables）")
        void customerRowsLockedBeforePrepaid() {
            doMerge();

            InOrder order = inOrder(customerMapper, prepaidBalanceMapper);
            order.verify(customerMapper).selectByIdForUpdate(1L);
            order.verify(customerMapper).selectByIdForUpdate(2L);
            order.verify(prepaidBalanceMapper).selectForUpdate(1L);
        }

        @Test
        @DisplayName("前払行同士も id 昇順でロックする")
        void prepaidRowsLockedInAscendingIdOrder() {
            service.merge(1L, 2L, "逆方向の統合", "田中");   // target=1, source=2

            InOrder order = inOrder(prepaidBalanceMapper);
            order.verify(prepaidBalanceMapper).selectForUpdate(1L);
            order.verify(prepaidBalanceMapper).selectForUpdate(2L);
        }
    }

    // ================================================================
    // 統合元のキャッシュ統計
    // ================================================================

    @Nested
    @DisplayName("統合元のキャッシュ統計")
    class SourceStats {

        @Test
        @DisplayName("統合元の取引件数・総額・最終取引日を明示的に0/NULLへ落とす")
        void sourceStatsAreZeroed() {
            // syncAllTransactionStats は伝票を持つ顧客しか触らないので、
            // 伝票を全部手放した統合元は統合前の合計を抱えたまま残ってしまう。
            doMerge();

            String setClause = capturedUpdateWrapperSetClause();
            assertThat(setClause).contains("total_transactions");
            assertThat(setClause).contains("total_amount");
            assertThat(setClause).contains("last_transaction_at");
        }

        @Test
        @DisplayName("ゼロ化の対象は統合元だけ（統合先には触れない）")
        void onlySourceIsZeroed() {
            doMerge();

            @SuppressWarnings("unchecked")
            ArgumentCaptor<com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<Customer>>
                    captor = ArgumentCaptor.forClass(
                            com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper.class);
            // UpdateWrapper 経由の更新は1回だけ（= 統合元のゼロ化のみ）
            verify(customerMapper, times(1)).update(eq(null), captor.capture());
            var wrapper = captor.getValue();
            wrapper.getSqlSegment();   // WHERE 句の組み立て（パラメータ束縛）を確定させる
            assertThat(wrapper.getSqlSegment()).contains("id");
            // WHERE 句に束縛された値は source(1) であって target(2) ではない
            assertThat(wrapper.getParamNameValuePairs()).containsValue(1L);
            assertThat(wrapper.getParamNameValuePairs()).doesNotContainValue(2L);
        }

        @Test
        @DisplayName("V79: 履歴退避の基線は「印を立てた後」に再計算し、その後で統計を同期・統合元を落とす（順序が命）")
        void archivedBaselineIsRecomputedAfterSourceIsFlagged() {
            // 退避側の伝票は付け替えられない。関数が merged_into_customer_id を辿って統合先へ算入し直す
            // ので、印（updateById）が先。統合元の古い累計は updateById で書き戻るので、落とすのは最後。
            source.setArchivedTransactions(529);
            MergeResultDTO result = doMerge();

            InOrder order = inOrder(customerMapper);
            order.verify(customerMapper).updateById(any(Customer.class));
            order.verify(customerMapper).recomputeArchivedBaseline();
            order.verify(customerMapper).syncAllTransactionStats();
            order.verify(customerMapper).update(eq(null), any());

            assertThat(result.getMovedCounts()).containsEntry("customer_archived_baseline", 529);
            assertThat(capturedUpdateWrapperSetClause())
                    .as("統合元の基線も落とす（関数と Java の 2 か所が同じ事実を言う）")
                    .contains("archived_transactions")
                    .contains("archived_last_transaction_at");
        }
    }

    // ================================================================
    // スナップショット不変性
    // ================================================================

    @Nested
    @DisplayName("スナップショットの不変性")
    class SnapshotImmutability {

        @Test
        @DisplayName("統合は id 参照のみを動かし、伝票の顧客名スナップショットには触れない")
        void doesNotTouchSnapshotColumns() {
            doMerge();

            // 付け替えSQLはすべて customer_id のみを SET する（*_name を書かない）。
            // MergeSqlScopeTest がSQL文字列レベルで固定しているのと合わせ、
            // ここでは「名前を書き換える別経路で識別子が動いていない」ことを担保する。
            // UpdateWrapper 経由の更新は統計カウンターのゼロ化だけ（下の SET 句検査）。
            assertThat(capturedUpdateWrapperSetClause())
                    .doesNotContain("name")
                    .doesNotContain("plate_no")
                    .doesNotContain("region");
            // updateById されるのは統合元1行（merged_into_customer_id を立てるだけ）
            ArgumentCaptor<Customer> captor = ArgumentCaptor.forClass(Customer.class);
            verify(customerMapper).updateById(captor.capture());
            assertThat(captor.getAllValues()).hasSize(1);
            // 統合元の名前自体も書き換えない（履歴の手がかりとして残す）
            assertThat(captor.getValue().getName()).isEqualTo("田中商店");
            assertThat(captor.getValue().getPlateNo()).isEqualTo("1234");
        }

        @Test
        @DisplayName("統合先の名前・車号は統合元に上書きされない")
        void targetIdentityUnchanged() {
            doMerge();

            assertThat(target.getName()).isEqualTo("田中商事");
            assertThat(target.getPlateNo()).isEqualTo("5678");
        }
    }

    // ================================================================
    // 拒否条件
    // ================================================================

    @Nested
    @DisplayName("統合の拒否条件")
    class Rejections {

        @Test
        @DisplayName("自分自身との統合は拒否する")
        void selfMergeRejected() {
            assertThatThrownBy(() -> service.merge(1L, 1L, "理由", "田中"))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("同じ顧客");
            verify(mergeMapper, never()).repointSlips(any(), any());
        }

        @Test
        @DisplayName("理由なしの統合は拒否する（取消が無いので責任の所在が要る）")
        void missingReasonRejected() {
            assertThatThrownBy(() -> service.merge(2L, 1L, null, "田中"))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("統合理由は必須");
            assertThatThrownBy(() -> service.merge(2L, 1L, "   ", "田中"))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("統合理由は必須");
            verify(mergeMapper, never()).repointSlips(any(), any());
        }

        @Test
        @DisplayName("既に統合済みの顧客を統合元にはできない")
        void alreadyMergedSourceRejected() {
            source.setMergedIntoCustomerId(9L);

            assertThatThrownBy(this::merge)
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("統合元は既に統合済み");
            verify(mergeMapper, never()).repointSlips(any(), any());
        }

        @Test
        @DisplayName("既に統合済みの顧客を統合先にはできない（連鎖を作らない）")
        void alreadyMergedTargetRejected() {
            target.setMergedIntoCustomerId(9L);

            assertThatThrownBy(this::merge)
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("統合先は既に統合済み");
            verify(mergeMapper, never()).repointSlips(any(), any());
        }

        @Test
        @DisplayName("存在しない顧客は 404")
        void missingCustomerRejected() {
            when(customerMapper.selectById(eq(404L))).thenReturn(null);
            assertThatThrownBy(() -> service.merge(2L, 404L, "理由", "田中"))
                    .isInstanceOf(ResourceNotFoundException.class);
        }

        private void merge() {
            service.merge(2L, 1L, "理由", "田中");
        }
    }
}
