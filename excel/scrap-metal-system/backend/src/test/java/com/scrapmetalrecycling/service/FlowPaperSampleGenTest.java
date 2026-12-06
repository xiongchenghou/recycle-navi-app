package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.CompanySettings;
import com.scrapmetalrecycling.entity.Invoice;
import com.scrapmetalrecycling.entity.Shipment;
import com.scrapmetalrecycling.entity.ShipmentItem;
import com.scrapmetalrecycling.mapper.ShipmentItemMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;

import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

/** 流し込みの紙（支払明細書・請求書）の見本。-Dsample.out=<dir> 付きのときだけ走る */
@EnabledIfSystemProperty(named = "sample.out", matches = ".+")
class FlowPaperSampleGenTest {

    private final PayableStatementPdfService payable =
            new PayableStatementPdfService(null, null, null, null);

    /** 品目概要だけ答えるスタブ（DB を経由せずに版面を出すため） */
    private static final ShipmentItemMapper ITEMS = org.mockito.Mockito.mock(ShipmentItemMapper.class);
    static {
        org.mockito.Mockito.when(ITEMS.findByShipmentId(org.mockito.ArgumentMatchers.anyLong()))
                .thenReturn(List.of(ShipmentItem.builder().productName("鉄スクラップ").build(),
                                    ShipmentItem.builder().productName("銅線").build()));
    }
    private final InvoicePdfService invoice = new InvoicePdfService(null, null, ITEMS, null, null);

    private static Invoice inv(String customer, String sub, String tax, String total) {
        return Invoice.builder().id(10L).invoiceNo("INV-202608-001").customerId(9L)
                .customerName(customer).status("ISSUED")
                .issueDate(LocalDate.of(2026, 8, 31)).closingDate(LocalDate.of(2026, 8, 31))
                .dueDate(LocalDate.of(2026, 9, 30))
                .subtotal(new BigDecimal(sub)).taxAmount(new BigDecimal(tax))
                .totalAmount(new BigDecimal(total)).paidAmount(BigDecimal.ZERO)
                .notes("お振込手数料は貴社にてご負担願います。").build();
    }

    private static List<Shipment> shipments(int n) {
        List<Shipment> out = new ArrayList<>();
        for (int i = 1; i <= n; i++) {
            out.add(Shipment.builder().id((long) (70 + i))
                    .shipmentNo(String.format("S-202608%02d-%03d", (i % 28) + 1, i))
                    .shipmentDate(LocalDateTime.of(2026, 8, (i % 28) + 1, 10, 0))
                    .subtotalExclTax(new BigDecimal("90909")).build());
        }
        return out;
    }

    private static String stamp() {
        try { return Files.readString(Path.of(System.getProperty("sample.stamp", "/dev/null"))); }
        catch (Exception e) { return null; }
    }

    private static CompanySettings cs() {
        return CompanySettings.builder().id(1L)
                .companyName("仁和商事(株)").postalCode("〒243-0023")
                .address("神奈川県厚木市戸田1282").phone("046-401-1806")
                .registrationNumber("T1234567890123")
                .stampImage(stamp()).build();
    }

    private static List<PayableStatementPdfService.StatementLine> lines(int n) {
        List<PayableStatementPdfService.StatementLine> out = new ArrayList<>();
        for (int i = 1; i <= n; i++) {
            out.add(new PayableStatementPdfService.StatementLine(
                    50000 + i, LocalDate.of(2026, 8, (i % 28) + 1),
                    new BigDecimal("123456"), BigDecimal.ZERO, new BigDecimal("123456")));
        }
        return out;
    }

    private void write(String name, byte[] b) throws Exception {
        Path p = Path.of(System.getProperty("sample.out"), name);
        Files.createDirectories(p.getParent());
        Files.write(p, b);
        System.out.printf("  書き出し %-38s %6.1f KB%n", name, b.length / 1024.0);
    }

    @Test
    void generate() throws Exception {
        write("A1_支払明細書_短い名前.pdf", payable.buildPdf(
                "北村金属", "T9876543210987", LocalDate.of(2026, 9, 10), lines(3), cs()));

        // ⚠️ 本番の実顧客で最長級。伝票では 33% 列に入れると切り捨てが出た名前
        write("A2_支払明細書_最長の名前.pdf", payable.buildPdf(
                "(株)ＣＸＺリューションズ（Ｔ５０１０００１１０２１７８）", "T5010001102178",
                LocalDate.of(2026, 9, 10), lines(3), cs()));

        write("A3_支払明細書_明細60件.pdf", payable.buildPdf(
                "リプロ", "T1111111111111", LocalDate.of(2026, 9, 30), lines(60), cs()));

        write("A4_支払明細書_印なし.pdf", payable.buildPdf(
                "北村金属", null, LocalDate.of(2026, 9, 10), lines(3),
                CompanySettings.builder().id(1L).companyName("仁和商事(株)")
                        .address("神奈川県厚木市戸田1282").phone("046-401-1806").build()));

        // ---- 請求書 ----
        write("B1_請求書_短い名前.pdf", invoice.buildPdf(
                inv("富山繫", "909090", "90909", "999999"), shipments(3), cs()));

        write("B2_請求書_最長の名前.pdf", invoice.buildPdf(
                inv("(株)ＣＸＺリューションズ（Ｔ５０１０００１１０２１７８）",
                        "909090", "90909", "999999"), shipments(3), cs()));

        write("B3_請求書_出荷40件.pdf", invoice.buildPdf(
                inv("北村金属", "3636360", "363636", "3999996"), shipments(40), cs()));
    }
}
