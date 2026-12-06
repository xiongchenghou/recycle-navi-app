package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.scrapmetalrecycling.dto.InvoiceDTO;
import com.scrapmetalrecycling.entity.Invoice;
import com.scrapmetalrecycling.entity.Shipment;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.InvoiceMapper;
import com.scrapmetalrecycling.mapper.PaymentAllocationMapper;
import com.scrapmetalrecycling.mapper.ShipmentMapper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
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
import static org.mockito.Mockito.*;

/**
 * invoices 表に同居する 2 種類の行の境界（F8-D）。
 *
 * <p>この表には性質の違うものが混ざっている:</p>
 * <ul>
 *   <li><b>請求書番号メモ</b>(ACTIVE/INACTIVE) — 顧客詳細で現場が手入力する覚え書き</li>
 *   <li><b>発行済みの請求書</b>(ISSUED/PARTIAL/PAID/CANCELLED) — 出荷を集約した債権</li>
 * </ul>
 *
 * <p>混ざったままだと 2 つ壊れる。①メモ用の PUT で発行済みのステータスを書き換えられ、
 * 「消込済みは取消不可」ガードも出荷の紐付け解除も丸ごと迂回できる。②売掛金画面の
 * 一覧にメモ行が混じり、件数がそのまま「今月の請求は N 件」として出る。</p>
 *
 * <p>発行・ロールアップ・取消そのものは {@link InvoiceServiceGenerationTest} が見ている。
 * ここは境界だけ。</p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("InvoiceService: 番号メモと発行済み請求書の境界（F8-D）")
class InvoiceServiceMemoBoundaryTest {

    @Mock private InvoiceMapper invoiceMapper;
    @Mock private CustomerMapper customerMapper;
    @Mock private ShipmentMapper shipmentMapper;
    @Mock private PaymentAllocationMapper paymentAllocationMapper;
    @Mock private ShipmentService shipmentService;

    @InjectMocks private InvoiceService invoiceService;

    @BeforeAll
    static void initTableInfo() {
        TableInfoHelper.initTableInfo(
                new MapperBuilderAssistant(new MybatisConfiguration(), ""), Shipment.class);
    }

    private Invoice invoice(Long id, String no, String status) {
        return Invoice.builder().id(id).invoiceNo(no).status(status)
                .customerId(1L).customerName("富山繫")
                .totalAmount(new BigDecimal("150000")).paidAmount(BigDecimal.ZERO)
                .build();
    }

    // ========== メモ用 PUT が発行済みを侵さない ==========

    @Test
    @DisplayName("発行済みはメモ用 PUT でステータスを書き換えられない（取消ガードの迂回路になる）")
    void issuedInvoiceRejectsStatusRewrite() {
        when(invoiceMapper.selectById(10L)).thenReturn(invoice(10L, "INV-202609-001", "PARTIAL"));

        assertThatThrownBy(() -> invoiceService.update(10L,
                InvoiceDTO.builder().status("CANCELLED").build()))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("直接変更できません");
        verify(invoiceMapper, never()).updateById(any(Invoice.class));
    }

    @Test
    @DisplayName("発行済みは番号も書き換えられない（税理士に出した番号が黙って変わる）")
    void issuedInvoiceRejectsNumberRewrite() {
        when(invoiceMapper.selectById(10L)).thenReturn(invoice(10L, "INV-202609-001", "ISSUED"));

        assertThatThrownBy(() -> invoiceService.update(10L,
                InvoiceDTO.builder().invoiceNo("INV-202609-999").build()))
                .isInstanceOf(IllegalStateException.class);
    }

    @Test
    @DisplayName("取消済みも同じく守る（CANCELLED から ISSUED に戻せない）")
    void cancelledInvoiceCannotBeRevived() {
        when(invoiceMapper.selectById(10L)).thenReturn(invoice(10L, "INV-202609-001", "CANCELLED"));

        assertThatThrownBy(() -> invoiceService.update(10L,
                InvoiceDTO.builder().status("ISSUED").build()))
                .isInstanceOf(IllegalStateException.class);
    }

    @Test
    @DisplayName("発行済みでも備考は書ける（先方担当者の申し送りは現場が足す）")
    void notesStayEditableOnIssuedInvoice() {
        Invoice inv = invoice(10L, "INV-202609-001", "ISSUED");
        when(invoiceMapper.selectById(10L)).thenReturn(inv);

        invoiceService.update(10L, InvoiceDTO.builder().notes("先方担当者が変更").build());

        assertThat(inv.getNotes()).isEqualTo("先方担当者が変更");
        assertThat(inv.getStatus()).isEqualTo("ISSUED");
        verify(invoiceMapper).updateById(any(Invoice.class));
    }

    @Test
    @DisplayName("同じ値を送り直すのは通す（画面が全項目を送っても弾かない）")
    void resendingIdenticalValuesIsNotRejected() {
        Invoice inv = invoice(10L, "INV-202609-001", "ISSUED");
        when(invoiceMapper.selectById(10L)).thenReturn(inv);

        invoiceService.update(10L, InvoiceDTO.builder()
                .invoiceNo("INV-202609-001").status("ISSUED").notes("備考").build());

        assertThat(inv.getNotes()).isEqualTo("備考");
    }

    @Test
    @DisplayName("番号メモ行(ACTIVE)は従来どおり番号もステータスも変えられる")
    void memoRowStaysFullyEditable() {
        Invoice memo = invoice(20L, "A-123", "ACTIVE");
        when(invoiceMapper.selectById(20L)).thenReturn(memo);

        invoiceService.update(20L, InvoiceDTO.builder().invoiceNo("A-456").status("INACTIVE").build());

        assertThat(memo.getInvoiceNo()).isEqualTo("A-456");
        assertThat(memo.getStatus()).isEqualTo("INACTIVE");
    }

    // ========== 一覧がメモ行を含まない ==========

    // ========== メモ用 DELETE / POST は番号メモ行しか触れない（P1-5・方案 b・2026-09-26） ==========

    @Test
    @DisplayName("🔴 取消済みの請求書はメモ用 DELETE で消せない（取消の記録ごと消える）")
    void cancelledInvoiceCannotBeDeletedThroughMemoPath() {
        when(invoiceMapper.selectById(20L)).thenReturn(invoice(20L, "INV-202609-002", "CANCELLED"));

        assertThatThrownBy(() -> invoiceService.delete(20L))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("番号メモ");
        verify(invoiceMapper, never()).deleteById(anyLong());
    }

    @Test
    @DisplayName("下書き（DRAFT）の請求書もメモ用 DELETE では消せない")
    void draftInvoiceCannotBeDeletedThroughMemoPath() {
        when(invoiceMapper.selectById(21L)).thenReturn(invoice(21L, "INV-202609-003", "DRAFT"));

        assertThatThrownBy(() -> invoiceService.delete(21L)).isInstanceOf(IllegalStateException.class);
        verify(invoiceMapper, never()).deleteById(anyLong());
    }

    @Test
    @DisplayName("番号メモ行（ACTIVE / INACTIVE / 旧行の null）は従来どおり消せる")
    void memoRowsStayDeletable() {
        when(invoiceMapper.selectById(30L)).thenReturn(invoice(30L, "T-123", "ACTIVE"));
        when(invoiceMapper.selectById(31L)).thenReturn(invoice(31L, "T-124", "INACTIVE"));
        when(invoiceMapper.selectById(32L)).thenReturn(invoice(32L, "T-125", null));

        invoiceService.delete(30L);
        invoiceService.delete(31L);
        invoiceService.delete(32L);

        verify(invoiceMapper).deleteById(30L);
        verify(invoiceMapper).deleteById(31L);
        verify(invoiceMapper).deleteById(32L);
    }

    @Test
    @DisplayName("メモ用 POST は状態を送られても番号メモ（ACTIVE）しか作らない（発行済みを偽造できない）")
    void memoCreateAlwaysMakesActiveMemo() {
        when(customerMapper.selectById(1L)).thenReturn(
                com.scrapmetalrecycling.entity.Customer.builder().id(1L).name("富山繫").build());
        InvoiceDTO dto = new InvoiceDTO();
        dto.setInvoiceNo("T-999");
        dto.setCustomerId(1L);
        dto.setStatus("ISSUED");

        InvoiceDTO created = invoiceService.create(dto);

        assertThat(created.getStatus()).isEqualTo("ACTIVE");
        verify(invoiceMapper).insert(org.mockito.ArgumentMatchers.<Invoice>argThat(i -> "ACTIVE".equals(i.getStatus())));
    }

    @Test
    @DisplayName("売掛金画面の一覧は発行済みだけ — 件数列は 1 往復で埋める")
    void issuedListCarriesShipmentCounts() {
        when(invoiceMapper.findIssuedFamily()).thenReturn(List.of(
                invoice(10L, "INV-202609-001", "ISSUED"),
                invoice(11L, "INV-202609-002", "PAID")));
        when(invoiceMapper.countShipmentsByInvoice()).thenReturn(List.of(
                Map.of("invoice_id", 10L, "cnt", 3L)));

        List<InvoiceDTO> list = invoiceService.listIssued();

        assertThat(list).hasSize(2);
        assertThat(list.get(0).getShipmentCount()).isEqualTo(3);
        // 紐付けが無くても空欄ではなく 0（画面で「—」と 0 を区別させない）
        assertThat(list.get(1).getShipmentCount()).isZero();
        // 請求書 1 件ずつ数えに行かない
        verify(invoiceMapper, times(1)).countShipmentsByInvoice();
    }

    @Test
    @DisplayName("発行済みが 1 件も無ければ件数の問い合わせもしない")
    void emptyListSkipsTheCountQuery() {
        when(invoiceMapper.findIssuedFamily()).thenReturn(List.of());

        assertThat(invoiceService.listIssued()).isEmpty();
        verify(invoiceMapper, never()).countShipmentsByInvoice();
    }

    // ========== 内訳の下钻 ==========

    @Test
    @DisplayName("内訳は転記済みの金額と消込済み額を返す（再計算しない）")
    void shipmentBreakdownReadsTransferredAmounts() {
        Shipment s = Shipment.builder().id(71L).shipmentNo("S-20260910-001")
                .shipmentDate(LocalDateTime.of(2026, 9, 10, 10, 0))
                .status("partial_paid").totalInclTax(new BigDecimal("110000"))
                .slipId(500L).build();
        when(shipmentMapper.selectList(any())).thenReturn(List.of(s));
        when(paymentAllocationMapper.sumAllocatedByShipmentId(71L)).thenReturn(new BigDecimal("40000"));

        List<Map<String, Object>> rows = invoiceService.listShipments(10L);

        assertThat(rows).hasSize(1);
        assertThat(rows.get(0).get("shipmentNo")).isEqualTo("S-20260910-001");
        assertThat((BigDecimal) rows.get(0).get("totalInclTax")).isEqualByComparingTo("110000");
        assertThat((BigDecimal) rows.get(0).get("paidAmount")).isEqualByComparingTo("40000");
        assertThat(rows.get(0).get("slipId")).isEqualTo(500L);
        assertThat((BigDecimal) rows.get(0).get("feeAmount")).as("手数料で締めていなければ 0").isEqualByComparingTo("0");
    }

    @Test
    @DisplayName("振込手数料として締めた出荷: paidAmount は締まった額のまま・feeAmount に手数料だけ（画面で 2 行に分ける・裁定 275）")
    void shipmentBreakdownSeparatesTransferFee() {
        when(shipmentMapper.selectList(any())).thenReturn(List.of(
                Shipment.builder().id(71L).shipmentNo("S-1").status("paid").totalInclTax(new BigDecimal("110000")).build()));
        when(paymentAllocationMapper.sumAllocatedByShipmentId(71L)).thenReturn(new BigDecimal("110000"));
        when(paymentAllocationMapper.sumFeeByShipmentId(71L)).thenReturn(new BigDecimal("660"));

        List<Map<String, Object>> rows = invoiceService.listShipments(10L);

        assertThat((BigDecimal) rows.get(0).get("paidAmount")).isEqualByComparingTo("110000");
        assertThat((BigDecimal) rows.get(0).get("feeAmount")).isEqualByComparingTo("660");
    }

    @Test
    @DisplayName("消込がまだ無い出荷は 0 として返す（null を画面に流さない）")
    void unallocatedShipmentReportsZero() {
        when(shipmentMapper.selectList(any())).thenReturn(List.of(
                Shipment.builder().id(71L).shipmentNo("S-1").totalInclTax(new BigDecimal("110000")).build()));
        when(paymentAllocationMapper.sumAllocatedByShipmentId(anyLong())).thenReturn(null);

        List<Map<String, Object>> rows = invoiceService.listShipments(10L);

        assertThat((BigDecimal) rows.get(0).get("paidAmount")).isEqualByComparingTo("0");
    }
}
