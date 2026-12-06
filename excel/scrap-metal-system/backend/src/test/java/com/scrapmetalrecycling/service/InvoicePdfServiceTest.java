package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.entity.CompanySettings;
import com.scrapmetalrecycling.entity.Invoice;
import com.scrapmetalrecycling.entity.Shipment;
import com.scrapmetalrecycling.entity.ShipmentItem;
import com.scrapmetalrecycling.mapper.InvoiceMapper;
import com.scrapmetalrecycling.mapper.ShipmentItemMapper;
import com.scrapmetalrecycling.mapper.ShipmentMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.when;

/**
 * 請求書PDF生成スモークテスト（Part 4）
 * 非空バイト列が %PDF で始まることを検証する。
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("InvoicePdfService 請求書PDF生成テスト")
class InvoicePdfServiceTest {

    @Mock private InvoiceMapper invoiceMapper;
    @Mock private ShipmentMapper shipmentMapper;
    @Mock private ShipmentItemMapper shipmentItemMapper;
    @Mock private CompanySettingsService companySettingsService;

    @InjectMocks
    private InvoicePdfService invoicePdfService;

    @Test
    @DisplayName("PDF生成: 非空バイト列が %PDF ヘッダで始まる")
    void testGenerateNonEmptyPdf() {
        Invoice invoice = Invoice.builder()
                .id(10L)
                .invoiceNo("INV-202607-001")
                .customerId(9L)
                .customerName("富山繫")
                .status("ISSUED")
                .issueDate(LocalDate.of(2026, 7, 31))
                .closingDate(LocalDate.of(2026, 7, 31))
                .dueDate(LocalDate.of(2026, 8, 31))
                .subtotal(new BigDecimal("136364"))
                .taxAmount(new BigDecimal("13636"))
                .totalAmount(new BigDecimal("150000"))
                .paidAmount(BigDecimal.ZERO)
                .notes("お振込手数料は貴社にてご負担願います。")
                .build();
        when(invoiceMapper.selectById(10L)).thenReturn(invoice);

        when(shipmentMapper.selectList(any())).thenReturn(List.of(
                Shipment.builder().id(71L).shipmentNo("S-20260715-001")
                        .shipmentDate(LocalDateTime.of(2026, 7, 15, 10, 0))
                        .subtotalExclTax(new BigDecimal("90909")).build(),
                Shipment.builder().id(72L).shipmentNo("S-20260720-002")
                        .shipmentDate(LocalDateTime.of(2026, 7, 20, 14, 0))
                        .subtotalExclTax(new BigDecimal("45455")).build()));
        lenient().when(shipmentItemMapper.findByShipmentId(anyLong())).thenReturn(List.of(
                ShipmentItem.builder().productName("鉄スクラップ").build(),
                ShipmentItem.builder().productName("銅線").build()));

        when(companySettingsService.get()).thenReturn(CompanySettings.builder()
                .companyName("テストリサイクル株式会社")
                .postalCode("123-4567")
                .address("東京都テスト区1-2-3")
                .phone("03-1234-5678")
                .registrationNumber("T1234567890123")
                .build());

        byte[] pdf = invoicePdfService.generateInvoicePdf(10L);

        assertThat(pdf).isNotEmpty();
        assertThat(pdf.length).isGreaterThan(1000);
        String header = new String(pdf, 0, 4, StandardCharsets.US_ASCII);
        assertThat(header).isEqualTo("%PDF");
        // 大王裁定 2026-09-15（64-0）: この会社が出す紙に地色を置かない。
        PdfInkProbe.keep(pdf, "invoice.pdf");
        PdfInkProbe.assertNoInkedFill(pdf, "請求書");
        // 裁定 68-5: 合計表の区切りは明細表の縦線に乗る（線が紙の下まで通る）。
        PdfInkProbe.assertLowerTableAlignsWithUpper(pdf, "請求書");
    }

    @Test
    @DisplayName("存在しない請求書IDは ResourceNotFoundException")
    void testNotFoundThrows() {
        when(invoiceMapper.selectById(99L)).thenReturn(null);

        assertThatThrownBy(() -> invoicePdfService.generateInvoicePdf(99L))
                .isInstanceOf(ResourceNotFoundException.class);
    }

    @Test
    void mixedSaleOneYenDifferenceKeepsStoredInvoiceTaxFallback() {
        Shipment shipment = Shipment.builder().subtotalExclTax(new BigDecimal("10"))
                .taxAmount(new BigDecimal("2")).totalInclTax(new BigDecimal("12")).build();
        Invoice invoice = Invoice.builder().subtotal(new BigDecimal("10"))
                .taxAmount(new BigDecimal("2")).totalAmount(new BigDecimal("12")).build();
        java.util.List<?> groups = org.springframework.test.util.ReflectionTestUtils.invokeMethod(
                invoicePdfService,"buildTaxGroups",List.of(shipment),invoice);
        assertThat(groups).hasSize(1);
        assertThat((BigDecimal) org.springframework.test.util.ReflectionTestUtils.getField(groups.get(0),"taxAmount"))
                .isEqualByComparingTo("2");
        assertThat((BigDecimal) org.springframework.test.util.ReflectionTestUtils.getField(groups.get(0),"subtotal"))
                .isEqualByComparingTo("10");
    }

}
