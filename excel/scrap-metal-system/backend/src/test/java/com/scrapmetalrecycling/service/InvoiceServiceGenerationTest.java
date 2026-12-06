package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.InvoiceDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.Invoice;
import com.scrapmetalrecycling.entity.Shipment;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.InvoiceMapper;
import com.scrapmetalrecycling.mapper.PaymentAllocationMapper;
import com.scrapmetalrecycling.mapper.ShipmentMapper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeAll;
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
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.*;

/**
 * 請求書生成・入金ロールアップ・取消ガードのテスト（Part 3）
 *
 * 金額は紐付く出荷の確定金額の合算（再計算しない）:
 *   subtotal = Σ subtotal_excl_tax, tax = Σ tax_amount, total = Σ total_incl_tax
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("InvoiceService 請求書生成・ロールアップテスト")
class InvoiceServiceGenerationTest {

    @Mock private InvoiceMapper invoiceMapper;
    @Mock private CustomerMapper customerMapper;
    @Mock private ShipmentMapper shipmentMapper;
    @Mock private PaymentAllocationMapper paymentAllocationMapper;
    @Mock private ShipmentService shipmentService;

    @InjectMocks
    private InvoiceService invoiceService;

    private static final LocalDate CLOSING = LocalDate.of(2026, 7, 31);
    private static final LocalDate DUE = LocalDate.of(2026, 8, 31);

    @BeforeAll
    static void initTableInfo() {
        // LambdaUpdateWrapper.set() はエンティティの TableInfo キャッシュを即時参照するため、
        // 純ユニットテスト（Mapper モック）でも事前初期化が必要
        TableInfoHelper.initTableInfo(
                new MapperBuilderAssistant(new MybatisConfiguration(), ""), Shipment.class);
    }

    private Shipment shipment(Long id, Long customerId, String subtotal, String tax, String total) {
        return Shipment.builder()
                .id(id)
                .shipmentNo("S-2026071" + id + "-001")
                .shipmentDate(LocalDateTime.of(2026, 7, 15, 10, 0))
                .customerId(customerId)
                .customerName("富山繫")
                .status("awaiting_payment")
                .subtotalExclTax(new BigDecimal(subtotal))
                .taxAmount(new BigDecimal(tax))
                .totalInclTax(new BigDecimal(total))
                .build();
    }

    @BeforeEach
    void setUp() {
        lenient().when(invoiceMapper.insert(any(Invoice.class))).thenAnswer(inv -> {
            Invoice i = inv.getArgument(0);
            if (i.getId() == null) i.setId(10L);
            return 1;
        });
    }

    // ====================================================================
    //  generateForCustomer
    // ====================================================================

    @Nested
    @DisplayName("generateForCustomer: 単一顧客の請求書発行")
    class GenerateForCustomerTests {

        @Test
        @DisplayName("未請求出荷を集約して ISSUED 請求書を発行し出荷を紐付ける")
        void testGenerateAggregatesShipments() {
            when(customerMapper.selectById(9L)).thenReturn(Customer.builder().id(9L).name("富山繫").build());
            when(shipmentMapper.selectList(any())).thenReturn(List.of(
                    shipment(71L, 9L, "90909", "9091", "100000"),
                    shipment(72L, 9L, "45455", "4545", "50000")));
            when(invoiceMapper.selectCount(any())).thenReturn(0L);
            when(shipmentService.resolvePaymentDueDate(eq(9L), eq(CLOSING), any())).thenReturn(DUE);

            InvoiceDTO dto = invoiceService.generateForCustomer(9L, CLOSING);

            // 請求書本体
            ArgumentCaptor<Invoice> invCaptor = ArgumentCaptor.forClass(Invoice.class);
            verify(invoiceMapper).insert(invCaptor.capture());
            Invoice created = invCaptor.getValue();
            assertThat(created.getInvoiceNo()).isEqualTo("INV-202607-001");
            assertThat(created.getStatus()).isEqualTo("ISSUED");
            assertThat(created.getClosingDate()).isEqualTo(CLOSING);
            assertThat(created.getDueDate()).isEqualTo(DUE);
            assertThat(created.getIssueDate()).isNotNull();
            assertThat(created.getSubtotal()).isEqualByComparingTo(new BigDecimal("136364"));
            assertThat(created.getTaxAmount()).isEqualByComparingTo(new BigDecimal("13636"));
            assertThat(created.getTotalAmount()).isEqualByComparingTo(new BigDecimal("150000"));
            assertThat(created.getPaidAmount()).isEqualByComparingTo(BigDecimal.ZERO);
            // 出荷金額の整合: subtotal + tax == total（内税転記済みの出荷を合算しても保たれる）
            assertThat(created.getSubtotal().add(created.getTaxAmount()))
                    .isEqualByComparingTo(created.getTotalAmount());

            // 出荷2件が請求書に紐付く
            ArgumentCaptor<Shipment> shipCaptor = ArgumentCaptor.forClass(Shipment.class);
            verify(shipmentMapper, times(2)).updateById(shipCaptor.capture());
            assertThat(shipCaptor.getAllValues())
                    .allSatisfy(s -> assertThat(s.getInvoiceId()).isEqualTo(10L));

            assertThat(dto.getShipmentCount()).isEqualTo(2);
        }

        @Test
        @DisplayName("請求書番号は月内連番: 既存2件なら INV-yyyyMM-003")
        void testInvoiceNoSequence() {
            when(customerMapper.selectById(9L)).thenReturn(Customer.builder().id(9L).name("富山繫").build());
            when(shipmentMapper.selectList(any())).thenReturn(
                    List.of(shipment(71L, 9L, "90909", "9091", "100000")));
            when(invoiceMapper.selectCount(any())).thenReturn(2L);
            when(shipmentService.resolvePaymentDueDate(anyLong(), any(), any())).thenReturn(DUE);

            InvoiceDTO dto = invoiceService.generateForCustomer(9L, CLOSING);

            assertThat(dto.getInvoiceNo()).isEqualTo("INV-202607-003");
        }

        @Test
        @DisplayName("請求対象の出荷が無ければ IllegalStateException")
        void testNoEligibleShipmentsThrows() {
            when(customerMapper.selectById(9L)).thenReturn(Customer.builder().id(9L).name("富山繫").build());
            when(shipmentMapper.selectList(any())).thenReturn(List.of());

            assertThatThrownBy(() -> invoiceService.generateForCustomer(9L, CLOSING))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("請求対象の出荷がありません");
            verify(invoiceMapper, never()).insert(any(Invoice.class));
        }

        @Test
        @DisplayName("顧客が存在しなければ ResourceNotFoundException")
        void testCustomerNotFoundThrows() {
            when(customerMapper.selectById(99L)).thenReturn(null);

            assertThatThrownBy(() -> invoiceService.generateForCustomer(99L, CLOSING))
                    .isInstanceOf(ResourceNotFoundException.class);
        }
    }

    // ====================================================================
    //  generateMonthEnd
    // ====================================================================

    @Nested
    @DisplayName("generateMonthEnd: 月末一括発行")
    class MonthEndTests {

        @Test
        @DisplayName("未請求出荷を持つ全顧客に請求書を発行し顧客別結果を返す")
        void testMonthEndBatchGeneratesPerCustomer() {
            Shipment c9Ship = shipment(71L, 9L, "90909", "9091", "100000");
            Shipment c8Ship = shipment(81L, 8L, "45455", "4545", "50000");
            // 1回目: 候補一覧、2回目: 顧客9の対象、3回目: 顧客8の対象
            when(shipmentMapper.selectList(any())).thenReturn(
                    List.of(c9Ship, c8Ship), List.of(c9Ship), List.of(c8Ship));
            when(customerMapper.selectById(9L)).thenReturn(Customer.builder().id(9L).name("富山繫").build());
            when(customerMapper.selectById(8L)).thenReturn(Customer.builder().id(8L).name("西田金属").build());
            when(invoiceMapper.selectCount(any())).thenReturn(0L, 1L);
            when(shipmentService.resolvePaymentDueDate(anyLong(), any(), any())).thenReturn(DUE);

            List<Map<String, Object>> results = invoiceService.generateMonthEnd(CLOSING);

            assertThat(results).hasSize(2);
            assertThat(results.get(0).get("status")).isEqualTo("OK");
            assertThat(results.get(0).get("invoiceNo")).isEqualTo("INV-202607-001");
            assertThat(results.get(1).get("status")).isEqualTo("OK");
            assertThat(results.get(1).get("invoiceNo")).isEqualTo("INV-202607-002");
            verify(invoiceMapper, times(2)).insert(any(Invoice.class));
        }

        @Test
        @DisplayName("1顧客の失敗は他の顧客の発行を止めない（ERROR行として報告）")
        void testMonthEndContinuesOnPerCustomerError() {
            Shipment c9Ship = shipment(71L, 9L, "90909", "9091", "100000");
            Shipment c8Ship = shipment(81L, 8L, "45455", "4545", "50000");
            when(shipmentMapper.selectList(any())).thenReturn(
                    List.of(c9Ship, c8Ship), List.of(c9Ship), List.of(c8Ship));
            // 顧客9はマスタ欠損 → ERROR、顧客8は正常発行
            when(customerMapper.selectById(9L)).thenReturn(null);
            when(customerMapper.selectById(8L)).thenReturn(Customer.builder().id(8L).name("西田金属").build());
            when(invoiceMapper.selectCount(any())).thenReturn(0L);
            when(shipmentService.resolvePaymentDueDate(anyLong(), any(), any())).thenReturn(DUE);

            List<Map<String, Object>> results = invoiceService.generateMonthEnd(CLOSING);

            assertThat(results).hasSize(2);
            assertThat(results.get(0).get("status")).isEqualTo("ERROR");
            assertThat(results.get(1).get("status")).isEqualTo("OK");
            verify(invoiceMapper, times(1)).insert(any(Invoice.class));
        }
    }

    // ====================================================================
    //  入金ロールアップ
    // ====================================================================

    @Nested
    @DisplayName("入金ロールアップ: paid_amount 再計算とステータス遷移")
    class RollUpTests {

        private Invoice issuedInvoice() {
            return Invoice.builder()
                    .id(10L).invoiceNo("INV-202607-001")
                    .customerId(9L).status("ISSUED")
                    .totalAmount(new BigDecimal("150000"))
                    .paidAmount(BigDecimal.ZERO)
                    .build();
        }

        @Test
        @DisplayName("一部入金 → PARTIAL、paid_amount = 消込合計")
        void testPartialPaymentMakesPartial() {
            when(shipmentMapper.selectById(71L)).thenReturn(
                    Shipment.builder().id(71L).invoiceId(10L).build());
            when(invoiceMapper.selectById(10L)).thenReturn(issuedInvoice());
            when(shipmentMapper.selectList(any())).thenReturn(List.of(
                    shipment(71L, 9L, "90909", "9091", "100000"),
                    shipment(72L, 9L, "45455", "4545", "50000")));
            when(paymentAllocationMapper.sumAllocatedByShipmentId(71L)).thenReturn(new BigDecimal("100000"));
            when(paymentAllocationMapper.sumAllocatedByShipmentId(72L)).thenReturn(BigDecimal.ZERO);

            invoiceService.rollUpPaymentToInvoice(71L);

            ArgumentCaptor<Invoice> captor = ArgumentCaptor.forClass(Invoice.class);
            verify(invoiceMapper).updateById(captor.capture());
            assertThat(captor.getValue().getPaidAmount()).isEqualByComparingTo(new BigDecimal("100000"));
            assertThat(captor.getValue().getStatus()).isEqualTo("PARTIAL");
        }

        @Test
        @DisplayName("全額入金 → PAID")
        void testFullPaymentMakesPaid() {
            when(shipmentMapper.selectById(71L)).thenReturn(
                    Shipment.builder().id(71L).invoiceId(10L).build());
            when(invoiceMapper.selectById(10L)).thenReturn(issuedInvoice());
            when(shipmentMapper.selectList(any())).thenReturn(List.of(
                    shipment(71L, 9L, "90909", "9091", "100000"),
                    shipment(72L, 9L, "45455", "4545", "50000")));
            when(paymentAllocationMapper.sumAllocatedByShipmentId(71L)).thenReturn(new BigDecimal("100000"));
            when(paymentAllocationMapper.sumAllocatedByShipmentId(72L)).thenReturn(new BigDecimal("50000"));

            invoiceService.rollUpPaymentToInvoice(71L);

            ArgumentCaptor<Invoice> captor = ArgumentCaptor.forClass(Invoice.class);
            verify(invoiceMapper).updateById(captor.capture());
            assertThat(captor.getValue().getPaidAmount()).isEqualByComparingTo(new BigDecimal("150000"));
            assertThat(captor.getValue().getStatus()).isEqualTo("PAID");
        }

        @Test
        @DisplayName("請求書未紐付けの出荷はロールアップ対象外")
        void testUnlinkedShipmentSkipsRollUp() {
            when(shipmentMapper.selectById(71L)).thenReturn(
                    Shipment.builder().id(71L).invoiceId(null).build());

            invoiceService.rollUpPaymentToInvoice(71L);

            verify(invoiceMapper, never()).selectById(anyLong());
            verify(invoiceMapper, never()).updateById(any(Invoice.class));
        }
    }

    // ====================================================================
    //  取消・削除ガード
    // ====================================================================

    @Nested
    @DisplayName("cancelInvoice / delete ガード")
    class CancelAndDeleteTests {

        private Invoice issuedInvoice() {
            return Invoice.builder()
                    .id(10L).invoiceNo("INV-202607-001")
                    .customerId(9L).status("ISSUED")
                    .totalAmount(new BigDecimal("150000"))
                    .paidAmount(BigDecimal.ZERO)
                    .build();
        }

        @Test
        @DisplayName("未入金の請求書取消: 出荷の紐付けを一括解除し CANCELLED にする")
        void testCancelUnlinksShipments() {
            when(invoiceMapper.selectById(10L)).thenReturn(issuedInvoice());
            when(shipmentMapper.selectList(any())).thenReturn(
                    List.of(shipment(71L, 9L, "90909", "9091", "100000")));
            when(paymentAllocationMapper.sumAllocatedByShipmentId(71L)).thenReturn(BigDecimal.ZERO);

            InvoiceDTO dto = invoiceService.cancelInvoice(10L);

            assertThat(dto.getStatus()).isEqualTo("CANCELLED");
            // UpdateWrapper による invoice_id の明示的 NULL 化
            verify(shipmentMapper).update(isNull(), any());
            ArgumentCaptor<Invoice> captor = ArgumentCaptor.forClass(Invoice.class);
            verify(invoiceMapper).updateById(captor.capture());
            assertThat(captor.getValue().getStatus()).isEqualTo("CANCELLED");
        }

        @Test
        @DisplayName("入金消込済み（paid>0）の請求書は取消できない")
        void testCancelRejectedWhenPaid() {
            when(invoiceMapper.selectById(10L)).thenReturn(issuedInvoice());
            when(shipmentMapper.selectList(any())).thenReturn(
                    List.of(shipment(71L, 9L, "90909", "9091", "100000")));
            when(paymentAllocationMapper.sumAllocatedByShipmentId(71L)).thenReturn(new BigDecimal("30000"));

            assertThatThrownBy(() -> invoiceService.cancelInvoice(10L))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("取消できません");
            verify(shipmentMapper, never()).update(any(), any());
            verify(invoiceMapper, never()).updateById(any(Invoice.class));
        }

        @Test
        @DisplayName("発行済み（ISSUED）の請求書は削除できない — 先に取消が必要")
        void testDeleteIssuedInvoiceRejected() {
            when(invoiceMapper.selectById(10L)).thenReturn(issuedInvoice());

            assertThatThrownBy(() -> invoiceService.delete(10L))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("削除できません");
            verify(invoiceMapper, never()).deleteById(anyLong());
        }

        @Test
        @DisplayName("旧・発票号マスタ（ACTIVE）は削除できる。CANCELLED は取消の記録なので消させない（P1-5・2026-09-26 に変更）")
        void testDeleteLegacyAllowedButCancelledKept() {
            Invoice legacy = issuedInvoice();
            legacy.setStatus("ACTIVE");
            when(invoiceMapper.selectById(10L)).thenReturn(legacy);
            invoiceService.delete(10L);
            verify(invoiceMapper).deleteById(10L);

            // 以前（07-27）は CANCELLED も消せた。DELETE は番号メモ用の経路なので、番号メモ以外は 409（総指揮 0 の方案 b）
            Invoice cancelled = issuedInvoice();
            cancelled.setId(11L);
            cancelled.setStatus("CANCELLED");
            when(invoiceMapper.selectById(11L)).thenReturn(cancelled);
            assertThatThrownBy(() -> invoiceService.delete(11L)).isInstanceOf(IllegalStateException.class);
            verify(invoiceMapper, never()).deleteById(11L);
        }
    }
}
