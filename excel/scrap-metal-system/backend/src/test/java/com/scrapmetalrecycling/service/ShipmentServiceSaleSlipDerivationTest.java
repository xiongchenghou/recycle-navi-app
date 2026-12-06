package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.CustomerBillingRule;
import com.scrapmetalrecycling.entity.Shipment;
import com.scrapmetalrecycling.entity.ShipmentItem;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.entity.SlipItem;
import com.scrapmetalrecycling.mapper.CustomerBillingRuleMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.PaymentAllocationMapper;
import com.scrapmetalrecycling.mapper.ShipmentAdjustmentMapper;
import com.scrapmetalrecycling.mapper.ShipmentItemMapper;
import com.scrapmetalrecycling.mapper.ShipmentMapper;
import com.scrapmetalrecycling.mapper.ShipmentPhotoMapper;
import com.scrapmetalrecycling.mapper.SlipItemMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.*;

/**
 * SALE伝票 → 派生出荷（売掛金チェーン）テスト
 *
 * 税インバリアント（オーナー決定・テスト強制）:
 *   仕入伝票は内税 — totalAmount は消費税込み、taxAmount = round(total × 10/110)。
 *   派生出荷では外税10%を再適用してはならない:
 *     shipment.totalInclTax    == slip.totalAmount（1円単位で一致）
 *     shipment.taxAmount       == slip.taxAmount
 *     shipment.subtotalExclTax == slip.totalAmount − slip.taxAmount
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("ShipmentService SALE伝票派生（売掛金チェーン）テスト")
class ShipmentServiceSaleSlipDerivationTest {

    @Mock private ShipmentMapper shipmentMapper;
    @Mock private ShipmentItemMapper shipmentItemMapper;
    @Mock private ShipmentAdjustmentMapper shipmentAdjustmentMapper;
    @Mock private ShipmentPhotoMapper shipmentPhotoMapper;
    @Mock private PaymentAllocationMapper paymentAllocationMapper;
    @Mock private CustomerMapper customerMapper;
    @Mock private CustomerBillingRuleMapper customerBillingRuleMapper;
    @Mock private SlipItemMapper slipItemMapper;

    @InjectMocks
    private ShipmentService shipmentService;

    private static final LocalDateTime TX_DATE = LocalDateTime.of(2026, 7, 15, 10, 30);

    @BeforeEach
    void setUp() {
        lenient().when(shipmentMapper.insert(any(Shipment.class))).thenAnswer(inv -> {
            Shipment s = inv.getArgument(0);
            s.setId(77L);
            return 1;
        });
        lenient().when(shipmentMapper.maxDailySeqByNoPrefix(any())).thenReturn(0);
    }

    /** 内税SALE伝票: 合計100,000円（税込）、消費税 = round(100000×10/110) = 9,091円 */
    private Slip saleSlip(Long customerId) {
        BigDecimal total = new BigDecimal("100000");
        BigDecimal tax = total.multiply(BigDecimal.TEN)
                .divide(new BigDecimal("110"), 0, RoundingMode.HALF_UP); // 9091
        Slip slip = Slip.builder()
                .id(5L)
                .slipNo(40100)
                .transactionDate(TX_DATE)
                .customerId(customerId)
                .customerName("富山繫")
                .operatorName("テスト操作員")
                .slipType("SALE")
                .status("SAVED")
                .totalNetWeight(new BigDecimal("2000"))
                .totalAmount(total)
                .taxAmount(tax)
                .build();
        slip.setItems(List.of(
                SlipItem.builder().lineNo(1).productId(3L).productName("鉄スクラップ")
                        .netWeight(new BigDecimal("2000"))
                        .unitPrice(new BigDecimal("50"))
                        .amount(new BigDecimal("100000"))
                        .grossWeight(new BigDecimal("2100"))
                        .build()));
        return slip;
    }

    private Shipment derivedShipment(BigDecimal paidGuardTotal) {
        return Shipment.builder()
                .id(77L)
                .shipmentNo("S-20260715-001")
                .shipmentDate(TX_DATE)
                .customerName("富山繫")
                .status("awaiting_payment")
                .slipId(5L)
                .source("SLIP")
                .subtotalExclTax(new BigDecimal("90909"))
                .taxAmount(new BigDecimal("9091"))
                .totalInclTax(paidGuardTotal)
                .finalAmount(paidGuardTotal)
                .build();
    }

    // ====================================================================
    //  税インバリアント（最重要）
    // ====================================================================

    @Nested
    @DisplayName("税インバリアント: 内税転記（外税10%を再適用しない）")
    class TaxInvariantTests {

        @Test
        @DisplayName("派生出荷の金額 = 伝票の内税金額をそのまま転記（1円単位で一致）")
        void testDerivedTotalsMatchSlipToTheYen() {
            when(shipmentMapper.selectOne(any())).thenReturn(null);
            Slip slip = saleSlip(null);
            when(customerMapper.selectOne(any())).thenReturn(null); // 顧客解決不能

            shipmentService.createFromSaleSlip(slip);

            ArgumentCaptor<Shipment> captor = ArgumentCaptor.forClass(Shipment.class);
            verify(shipmentMapper).insert(captor.capture());
            Shipment created = captor.getValue();

            // インバリアント: 伝票（内税）と完全一致
            assertThat(created.getTotalInclTax()).isEqualByComparingTo(slip.getTotalAmount());
            assertThat(created.getTaxAmount()).isEqualByComparingTo(slip.getTaxAmount());
            assertThat(created.getSubtotalExclTax())
                    .isEqualByComparingTo(slip.getTotalAmount().subtract(slip.getTaxAmount()));

            // 外税再計算（subtotal + 10%）が二重適用されていないこと:
            // 二重適用なら totalInclTax = 100000 + 10000 = 110000 になる
            assertThat(created.getTotalInclTax()).isNotEqualByComparingTo(new BigDecimal("110000"));
            // 整合性: subtotal + tax == total
            assertThat(created.getSubtotalExclTax().add(created.getTaxAmount()))
                    .isEqualByComparingTo(created.getTotalInclTax());
        }

        @Test
        @DisplayName("refresh時も内税転記ルールを維持する")
        void testRefreshKeepsTaxInvariant() {
            Shipment existing = derivedShipment(new BigDecimal("100000"));
            when(shipmentMapper.selectOne(any())).thenReturn(existing);
            when(paymentAllocationMapper.sumAllocatedByShipmentId(77L)).thenReturn(BigDecimal.ZERO);

            // 金額を変更した伝票（税込80,000 / 税 7,273）
            Slip slip = saleSlip(null);
            slip.setTotalAmount(new BigDecimal("80000"));
            slip.setTaxAmount(new BigDecimal("7273"));

            boolean refreshed = shipmentService.refreshDerivedShipmentFromSlip(slip);

            assertThat(refreshed).isTrue();
            ArgumentCaptor<Shipment> captor = ArgumentCaptor.forClass(Shipment.class);
            verify(shipmentMapper).updateById(captor.capture());
            Shipment updated = captor.getValue();
            assertThat(updated.getTotalInclTax()).isEqualByComparingTo(new BigDecimal("80000"));
            assertThat(updated.getTaxAmount()).isEqualByComparingTo(new BigDecimal("7273"));
            assertThat(updated.getSubtotalExclTax()).isEqualByComparingTo(new BigDecimal("72727"));
        }
    }

    // ====================================================================
    //  派生作成
    // ====================================================================

    @Nested
    @DisplayName("createFromSaleSlip: 派生出荷の作成")
    class CreateTests {

        @Test
        @DisplayName("status=awaiting_payment, source=SLIP, slipId が設定される")
        void testDerivedShipmentMetadata() {
            when(shipmentMapper.selectOne(any())).thenReturn(null);
            when(customerMapper.selectOne(any())).thenReturn(null);

            shipmentService.createFromSaleSlip(saleSlip(null));

            ArgumentCaptor<Shipment> captor = ArgumentCaptor.forClass(Shipment.class);
            verify(shipmentMapper).insert(captor.capture());
            Shipment created = captor.getValue();
            assertThat(created.getStatus()).isEqualTo("awaiting_payment");
            assertThat(created.getSource()).isEqualTo("SLIP");
            assertThat(created.getSlipId()).isEqualTo(5L);
            assertThat(created.getShipmentNo()).startsWith("S-20260715-");
            assertThat(created.getConfirmedAt()).isNotNull();
        }

        @Test
        @DisplayName("明細は伝票の品名・正味重量・単価・金額を転記する")
        void testItemsCarrySlipDetails() {
            when(shipmentMapper.selectOne(any())).thenReturn(null);
            when(customerMapper.selectOne(any())).thenReturn(null);

            shipmentService.createFromSaleSlip(saleSlip(null));

            ArgumentCaptor<ShipmentItem> captor = ArgumentCaptor.forClass(ShipmentItem.class);
            verify(shipmentItemMapper).insert(captor.capture());
            ShipmentItem item = captor.getValue();
            assertThat(item.getShipmentId()).isEqualTo(77L);
            assertThat(item.getProductName()).isEqualTo("鉄スクラップ");
            assertThat(item.getNetWeight()).isEqualByComparingTo(new BigDecimal("2000"));
            assertThat(item.getAgreedUnitPrice()).isEqualByComparingTo(new BigDecimal("50"));
            assertThat(item.getLineAmount()).isEqualByComparingTo(new BigDecimal("100000"));
        }

        @Test
        @DisplayName("冪等: 同一slipIdの派生出荷が既に存在すれば再作成しない")
        void testIdempotency() {
            Shipment existing = derivedShipment(new BigDecimal("100000"));
            when(shipmentMapper.selectOne(any())).thenReturn(existing);

            Shipment result = shipmentService.createFromSaleSlip(saleSlip(null));

            assertThat(result).isSameAs(existing);
            verify(shipmentMapper, never()).insert(any(Shipment.class));
            verify(shipmentItemMapper, never()).insert(any(ShipmentItem.class));
        }

        @Test
        @DisplayName("顧客解決: customerId無し → 名前検索で顧客を解決し請求ルールで期日計算")
        void testCustomerResolvedByNameUsesBillingRule() {
            when(shipmentMapper.selectOne(any())).thenReturn(null);
            when(customerMapper.selectOne(any())).thenReturn(
                    Customer.builder().id(9L).name("富山繫").build());
            when(customerBillingRuleMapper.selectList(any())).thenReturn(List.of(
                    CustomerBillingRule.builder()
                            .id(1L).customerId(9L)
                            .conditionType("OTHER")
                            .actionDescription("30")
                            .priority(0).isActive(true)
                            .build()));

            shipmentService.createFromSaleSlip(saleSlip(null));

            ArgumentCaptor<Shipment> captor = ArgumentCaptor.forClass(Shipment.class);
            verify(shipmentMapper).insert(captor.capture());
            assertThat(captor.getValue().getCustomerId()).isEqualTo(9L);
            assertThat(captor.getValue().getPaymentDueDate())
                    .isEqualTo(TX_DATE.toLocalDate().plusDays(30));
        }

        @Test
        @DisplayName("顧客解決不能 → customerName のみ + デフォルト+30日の期日で作成")
        void testUnresolvableCustomerDefaultsPlus30Days() {
            when(shipmentMapper.selectOne(any())).thenReturn(null);
            when(customerMapper.selectOne(any())).thenReturn(null);

            shipmentService.createFromSaleSlip(saleSlip(null));

            ArgumentCaptor<Shipment> captor = ArgumentCaptor.forClass(Shipment.class);
            verify(shipmentMapper).insert(captor.capture());
            Shipment created = captor.getValue();
            assertThat(created.getCustomerId()).isNull();
            assertThat(created.getCustomerName()).isEqualTo("富山繫");
            assertThat(created.getPaymentDueDate()).isEqualTo(TX_DATE.toLocalDate().plusDays(30));
            // 顧客が解決できないので請求ルールは参照しない
            verify(customerBillingRuleMapper, never()).selectList(any());
        }

@Test
        @DisplayName("採番: 同日の途中1件が作廃で物理削除されても、生き残り番号と衝突しない")
        void testShipmentNoUsesMaxNotCountSoDeletionCannotCollide() {
            // 再現シナリオ（オーナー報告）:
            //   同じ日に 001 / 002 を発行 → 001 の伝票を取消（派生出荷は物理削除）
            //   → その日に残る行は 002 だけ。
            // 旧 COUNT 方式はここで 1 を返し 002 を再発行 → shipment_no の UNIQUE 違反。
            // MAX 方式は 2 を返すので 003 になる。
            when(shipmentMapper.selectOne(any())).thenReturn(null);
            when(customerMapper.selectOne(any())).thenReturn(null);
            when(shipmentMapper.maxDailySeqByNoPrefix("S-20260715-")).thenReturn(2);

            shipmentService.createFromSaleSlip(saleSlip(null));

            ArgumentCaptor<Shipment> captor = ArgumentCaptor.forClass(Shipment.class);
            verify(shipmentMapper).insert(captor.capture());
            assertThat(captor.getValue().getShipmentNo()).isEqualTo("S-20260715-003");
        }

@Test
        @DisplayName("採番: その日の出荷がまだ無ければ 001 から始まる")
        void testShipmentNoStartsAtOneOnAFreshDay() {
            // MAX=0（setUp の既定）→ 001。MAX 方式に変えても採番の起点は変わらないこと。
            when(shipmentMapper.selectOne(any())).thenReturn(null);
            when(customerMapper.selectOne(any())).thenReturn(null);

            shipmentService.createFromSaleSlip(saleSlip(null));

            ArgumentCaptor<Shipment> captor = ArgumentCaptor.forClass(Shipment.class);
            verify(shipmentMapper).insert(captor.capture());
            assertThat(captor.getValue().getShipmentNo()).isEqualTo("S-20260715-001");
        }

@Test
        @DisplayName("契約: 派生出荷の書込み3経路は NESTED（同じ接続の savepoint・伝票を巻き込まない）")
        void testDerivedShipmentWritesAreNestedSavepoints() {
            // モックにはトランザクションが無いので、隔離そのものは単体テストで再現できない。
            // 再現できないものを「テストしたふり」にせず、退行の引き金だけを固定する:
            //  - 注解が外れる（REQUIRED）と SlipService 側の try/catch は再び効かなくなり
            //    「出荷の失敗で伝票ごと消える」に戻る
            //  - REQUIRES_NEW に戻すと 2 本目の接続を要求し、同時保存でプールが自己デッドロックする
            // 実挙動は SlipCreatePoolStarvationIntegrationTest（実 PostgreSQL・プール 2 本）が見る。
            for (String name : List.of("createFromSaleSlip",
                    "removeDerivedShipmentBySlipId",
                    "refreshDerivedShipmentFromSlip",
                    "refreshDerivedShipmentFromGuardedSlip")) {
                java.lang.reflect.Method m = java.util.Arrays.stream(
                                ShipmentService.class.getDeclaredMethods())
                        .filter(x -> x.getName().equals(name))
                        .findFirst()
                        .orElseThrow(() -> new AssertionError("メソッドが見つかりません: " + name));
                org.springframework.transaction.annotation.Transactional tx =
                        m.getAnnotation(org.springframework.transaction.annotation.Transactional.class);
                assertThat(tx).as("%s のメソッドレベル @Transactional", name).isNotNull();
                assertThat(tx.propagation())
                        .as("%s は NESTED（savepoint）。REQUIRED だと失敗時に伝票ごと巻き戻り、"
                                + " REQUIRES_NEW だと 2 本目の接続でプールが固まる（どちらも本番で起きた）", name)
                        .isEqualTo(org.springframework.transaction.annotation
                                .Propagation.NESTED);
            }
        }
    }

    // ====================================================================
    //  削除ガード（消込済みなら保持）
    // ====================================================================

    @Nested
    @DisplayName("removeDerivedShipmentBySlipId: 削除と消込ガード")
    class RemoveTests {

        @Test
        @DisplayName("未消込の派生出荷は物理削除される")
        void testUnpaidDerivedShipmentDeleted() {
            when(shipmentMapper.selectOne(any())).thenReturn(derivedShipment(new BigDecimal("100000")));
            when(paymentAllocationMapper.sumAllocatedByShipmentId(77L)).thenReturn(BigDecimal.ZERO);

            boolean removed = shipmentService.removeDerivedShipmentBySlipId(5L);

            assertThat(removed).isTrue();
            verify(shipmentItemMapper).delete(any());
            verify(shipmentMapper).deleteById(77L);
        }

        @Test
        @DisplayName("消込済み（paid>0）の派生出荷は削除せず警告メモを残す（手動対応ガード）")
        void testPaidDerivedShipmentKept() {
            Shipment existing = derivedShipment(new BigDecimal("100000"));
            when(shipmentMapper.selectOne(any())).thenReturn(existing);
            when(paymentAllocationMapper.sumAllocatedByShipmentId(77L))
                    .thenReturn(new BigDecimal("30000"));

            boolean removed = shipmentService.removeDerivedShipmentBySlipId(5L);

            assertThat(removed).isFalse();
            verify(shipmentMapper, never()).deleteById(anyLong());
            verify(shipmentItemMapper, never()).delete(any());
            // 手動対応フラグ（警告メモ）が保存される
            ArgumentCaptor<Shipment> captor = ArgumentCaptor.forClass(Shipment.class);
            verify(shipmentMapper).updateById(captor.capture());
            assertThat(captor.getValue().getNotes()).contains("要確認");
        }

        @Test
        @DisplayName("請求書発行済み（invoiceId有り）の派生出荷も削除しない")
        void testInvoicedDerivedShipmentKept() {
            Shipment existing = derivedShipment(new BigDecimal("100000"));
            existing.setInvoiceId(10L);
            when(shipmentMapper.selectOne(any())).thenReturn(existing);
            when(paymentAllocationMapper.sumAllocatedByShipmentId(77L)).thenReturn(BigDecimal.ZERO);

            boolean removed = shipmentService.removeDerivedShipmentBySlipId(5L);

            assertThat(removed).isFalse();
            verify(shipmentMapper, never()).deleteById(anyLong());
        }

        @Test
        @DisplayName("派生出荷が存在しなければ何もしない（true返却）")
        void testNoDerivedShipmentNoop() {
            when(shipmentMapper.selectOne(any())).thenReturn(null);

            boolean removed = shipmentService.removeDerivedShipmentBySlipId(5L);

            assertThat(removed).isTrue();
            verify(shipmentMapper, never()).deleteById(anyLong());
        }
    }

    // ====================================================================
    //  更新（refresh）
    // ====================================================================

    @Nested
    @DisplayName("refreshDerivedShipmentFromSlip: 金額更新と消込ガード")
    class RefreshTests {

        @Test
        @DisplayName("消込済みなら更新せず警告メモのみ（unpaidガード）")
        void testPaidDerivedShipmentNotRefreshed() {
            Shipment existing = derivedShipment(new BigDecimal("100000"));
            when(shipmentMapper.selectOne(any())).thenReturn(existing);
            when(paymentAllocationMapper.sumAllocatedByShipmentId(77L))
                    .thenReturn(new BigDecimal("100000"));

            Slip slip = saleSlip(null);
            slip.setTotalAmount(new BigDecimal("999999"));

            boolean refreshed = shipmentService.refreshDerivedShipmentFromSlip(slip);

            assertThat(refreshed).isFalse();
            // 明細の作り直しは行われない
            verify(shipmentItemMapper, never()).delete(any());
            // 金額は旧値のまま（警告メモの updateById はあるが金額は不変）
            ArgumentCaptor<Shipment> captor = ArgumentCaptor.forClass(Shipment.class);
            verify(shipmentMapper).updateById(captor.capture());
            assertThat(captor.getValue().getTotalInclTax())
                    .isEqualByComparingTo(new BigDecimal("100000"));
        }

        @Test
        @DisplayName("派生出荷が無ければ新規作成にフォールバックする")
        void testRefreshCreatesWhenMissing() {
            when(shipmentMapper.selectOne(any())).thenReturn(null);
            when(customerMapper.selectOne(any())).thenReturn(null);

            boolean refreshed = shipmentService.refreshDerivedShipmentFromSlip(saleSlip(null));

            assertThat(refreshed).isTrue();
            verify(shipmentMapper).insert(any(Shipment.class));
        }

        @Test
        @DisplayName("未消込なら明細を作り直す")
        void testUnpaidRefreshRebuildsItems() {
            Shipment existing = derivedShipment(new BigDecimal("100000"));
            when(shipmentMapper.selectOne(any())).thenReturn(existing);
            when(paymentAllocationMapper.sumAllocatedByShipmentId(77L)).thenReturn(BigDecimal.ZERO);

            boolean refreshed = shipmentService.refreshDerivedShipmentFromSlip(saleSlip(null));

            assertThat(refreshed).isTrue();
            verify(shipmentItemMapper).delete(any());
            verify(shipmentItemMapper).insert(any(ShipmentItem.class));
        }
    }

    // ====================================================================
    //  検収訂正（守門を通った更新）の後に入金予定日を引き直す（売鉄記録 v7 第 2 便）
    // ====================================================================

    @Nested
    @DisplayName("refreshDerivedShipmentFromGuardedSlip: 入金予定日の引き直し")
    class GuardedDueDateTests {

        private Customer termsCustomer() {
            return Customer.builder().id(9L).name("富山繫").salesClosingDay(20).salesPaymentDay(10).build();
        }

        @Test
        @DisplayName("買主に締め・支払の条件があれば、訂正後の期日は条件から引き直す（7/15 → 締 20・払 10 で 8/10）")
        void guardedRefreshRecomputesDueDateFromTerms() {
            Shipment existing = derivedShipment(new BigDecimal("100000"));
            existing.setCustomerId(9L);
            existing.setPaymentDueDate(LocalDate.of(2026, 8, 14));   // 作った時の +30 日
            when(shipmentMapper.selectOne(any())).thenReturn(existing);
            when(paymentAllocationMapper.sumAllocatedByShipmentId(77L)).thenReturn(BigDecimal.ZERO);
            when(customerMapper.selectById(9L)).thenReturn(termsCustomer());

            Slip slip = saleSlip(9L);
            slip.setTotalAmount(new BigDecimal("90000"));
            shipmentService.refreshDerivedShipmentFromGuardedSlip(slip);

            ArgumentCaptor<Shipment> captor = ArgumentCaptor.forClass(Shipment.class);
            verify(shipmentMapper).updateById(captor.capture());
            assertThat(captor.getValue().getPaymentDueDate()).isEqualTo(LocalDate.of(2026, 8, 10));
        }

        @Test
        @DisplayName("人が期日を変えた出荷（[期日変更]）は引き直さない")
        void guardedRefreshKeepsManuallyChangedDueDate() {
            Shipment existing = derivedShipment(new BigDecimal("100000"));
            existing.setCustomerId(9L);
            existing.setPaymentDueDate(LocalDate.of(2026, 9, 30));
            existing.setNotes("[期日変更] 2026-08-14 → 2026-09-30 (管理者 2026-07-20 10:00)");
            when(shipmentMapper.selectOne(any())).thenReturn(existing);
            when(paymentAllocationMapper.sumAllocatedByShipmentId(77L)).thenReturn(BigDecimal.ZERO);

            shipmentService.refreshDerivedShipmentFromGuardedSlip(saleSlip(9L));

            ArgumentCaptor<Shipment> captor = ArgumentCaptor.forClass(Shipment.class);
            verify(shipmentMapper).updateById(captor.capture());
            assertThat(captor.getValue().getPaymentDueDate()).isEqualTo(LocalDate.of(2026, 9, 30));
            verify(customerMapper, never()).selectById(anyLong());
        }

        @Test
        @DisplayName("守門を通らない更新（1 引数版）は期日に触らない")
        void unguardedRefreshLeavesDueDate() {
            Shipment existing = derivedShipment(new BigDecimal("100000"));
            existing.setCustomerId(9L);
            existing.setPaymentDueDate(LocalDate.of(2026, 8, 14));
            when(shipmentMapper.selectOne(any())).thenReturn(existing);
            when(paymentAllocationMapper.sumAllocatedByShipmentId(77L)).thenReturn(BigDecimal.ZERO);

            shipmentService.refreshDerivedShipmentFromSlip(saleSlip(9L));

            ArgumentCaptor<Shipment> captor = ArgumentCaptor.forClass(Shipment.class);
            verify(shipmentMapper).updateById(captor.capture());
            assertThat(captor.getValue().getPaymentDueDate()).isEqualTo(LocalDate.of(2026, 8, 14));
        }
    }

    @Test
    void derivedInclusivePriceRemainsRawAndKeepsModeWithoutReAddingTax() {
        Slip slip = saleSlip(9L); slip.setTaxRate(new BigDecimal("10"));
        slip.setTotalAmount(new BigDecimal("550")); slip.setTaxAmount(new BigDecimal("50"));
        slip.setItems(List.of(SlipItem.builder().lineNo(1).productName("テスト品")
                .unitPrice(new BigDecimal("550")).priceTaxMode("INCL").netWeight(BigDecimal.ONE)
                .amount(new BigDecimal("550")).build()));
        shipmentService.createFromSaleSlip(slip);
        ArgumentCaptor<ShipmentItem> item = ArgumentCaptor.forClass(ShipmentItem.class);
        verify(shipmentItemMapper).insert(item.capture());
        assertThat(item.getValue().getAgreedUnitPrice()).isEqualByComparingTo("550");
        assertThat(item.getValue().getPriceTaxMode()).isEqualTo("INCL");
        ArgumentCaptor<Shipment> header = ArgumentCaptor.forClass(Shipment.class);
        verify(shipmentMapper).insert(header.capture());
        assertThat(header.getValue().getTotalInclTax()).isEqualByComparingTo("550");
        assertThat(header.getValue().getSubtotalExclTax()).isEqualByComparingTo("500");
    }


    @Test
    void updateMissingModeRetainsInclusiveOnlyWhenOriginalProductAndPriceStillMatch() {
        ShipmentItem original = ShipmentItem.builder().productId(3L).productName("テスト")
                .agreedUnitPrice(new BigDecimal("550.00")).priceTaxMode("INCL").build();
        var request = com.scrapmetalrecycling.dto.CreateShipmentRequest.CreateShipmentItemRequest.builder()
                .productId(3L).productName("テスト").agreedUnitPrice(new BigDecimal("550")).ourWeight(BigDecimal.TEN).build();
        assertThat(ShipmentService.resolveUpdatedPriceMode(request, original)).isEqualTo("INCL");
        request.setAgreedUnitPrice(new BigDecimal("600"));
        assertThat(ShipmentService.resolveUpdatedPriceMode(request, original)).isEqualTo("EXCL");
        request.setPriceTaxMode("INCL");
        assertThat(ShipmentService.resolveUpdatedPriceMode(request, original)).isEqualTo("INCL");
        request.setPriceTaxMode(null); request.setAgreedUnitPrice(new BigDecimal("550")); request.setProductId(4L);
        assertThat(ShipmentService.resolveUpdatedPriceMode(request, original)).isEqualTo("EXCL");
    }

    @Test
    void explicitInclusiveShipmentUpdateKeepsEightPercentAndDoesNotAddItTwice() {
        Shipment shipment = Shipment.builder().id(77L).status("draft").taxRate(new BigDecimal("8")).build();
        when(shipmentMapper.selectById(77L)).thenReturn(shipment);
        when(shipmentItemMapper.selectList(any())).thenReturn(List.of());
        when(shipmentItemMapper.findByShipmentId(77L)).thenReturn(List.of());
        var request = com.scrapmetalrecycling.dto.CreateShipmentRequest.builder()
                .operatorName("テスト").customerName("テスト買主")
                .items(List.of(com.scrapmetalrecycling.dto.CreateShipmentRequest.CreateShipmentItemRequest.builder()
                        .productName("テスト").agreedUnitPrice(new BigDecimal("108")).priceTaxMode("INCL")
                        .ourWeight(BigDecimal.ONE).build())).build();
        shipmentService.update(77L, request);
        assertThat(shipment.getTotalInclTax()).isEqualByComparingTo("108");
        assertThat(shipment.getTaxAmount()).isEqualByComparingTo("8");
        assertThat(shipment.getSubtotalExclTax()).isEqualByComparingTo("100");
    }

}
