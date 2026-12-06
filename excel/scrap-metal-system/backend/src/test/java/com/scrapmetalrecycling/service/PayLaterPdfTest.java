package com.scrapmetalrecycling.service;

import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfReader;
import com.itextpdf.kernel.pdf.canvas.parser.PdfTextExtractor;
import com.scrapmetalrecycling.dto.SlipPrintDTO;
import com.scrapmetalrecycling.entity.CompanySettings;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 後日払い（大王 2026-09-27）の紙: 標題の真下に「未払　お支払予定日 M/D（曜）」、払った後の補印は「支払済 M/D」。
 * 印を足しても 1 枚に収まり、脚注（印紙代・価格の注記）が落ちないこと —— 行の縦予算を崩していない証拠。
 * {@code -Dsample.out=<dir>} を付けると見本 PDF も書き出す（目視用）。
 */
@DisplayName("後日払いの紙の印（標題の下・縦予算を崩さない）")
class PayLaterPdfTest {

    private final PdfService pdf = new PdfService(null, null);

    private static CompanySettings company() {
        return CompanySettings.builder().id(1L)
                .companyName("仁和商事(株)").postalCode("〒243-0023")
                .address("神奈川県厚木市戸田1282").phone("046-401-1806").fax("046-401-1806")
                .businessHours("8:00-19:00 年中無休(年始年末除外)")
                .footerNote1("※5万円以上は、印紙代:200円はお客様のご負担となります。")
                .footerNote2("＊価格に疑問がある場合はお知らせください、適切な範囲で調整いたします。")
                .copy1Label("仕入伝票(控)").copy2Label("仕入伝票").invoiceTitle("仕入伝票")
                .weightTicketTitle("計量票").build();
    }

    private static SlipPrintDTO.SlipItemPrintDTO item(int no, String name, String w, String up, String amt) {
        return SlipPrintDTO.SlipItemPrintDTO.builder().lineNo(no).productName(name)
                .grossWeight(new BigDecimal(w)).netWeight(new BigDecimal(w))
                .unitPrice(new BigDecimal(up)).amount(new BigDecimal(amt)).build();
    }

    /** 明細 7 行（縦がいちばん苦しい形）・備考あり */
    private static SlipPrintDTO.SlipPrintDTOBuilder slip() {
        return SlipPrintDTO.builder().slipNo(100231).slipType("PURCHASE")
                .transactionDate(LocalDateTime.of(2026, 9, 27, 10, 5))
                .customerName("山本商店").plateNo("1234").operatorName("四本松 誠")
                .remarks("後日払いの見本")
                .items(List.of(item(1, "ピカ線", "32.0", "1380", "44160"), item(2, "雑線B", "41.5", "420", "17430"),
                        item(3, "真鍮", "8.3", "823", "6830"), item(4, "アルミ缶", "12.0", "150", "1800"),
                        item(5, "ステンレス", "20.0", "120", "2400"), item(6, "鉄くず", "300.0", "40", "12000"),
                        item(7, "モーター", "15.0", "80", "1200")))
                .totalNetWeight(new BigDecimal("428.8"))
                .totalAmountBeforeTax(new BigDecimal("78018")).taxRate(new BigDecimal("10.00"))
                .taxAmount(new BigDecimal("7802")).totalAmount(new BigDecimal("85820"));
    }

    private static String text(byte[] bytes) throws Exception {
        try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(bytes)))) {
            StringBuilder sb = new StringBuilder();
            for (int i = 1; i <= doc.getNumberOfPages(); i++) sb.append(PdfTextExtractor.getTextFromPage(doc.getPage(i)));
            assertThat(doc.getNumberOfPages()).as("1 枚に収まる").isEqualTo(1);
            // 抜き出した字は康熙部首の字形（⼊・⽇ 等）で返ることがあるので NFKC で揃える
            return java.text.Normalizer.normalize(sb.toString(), java.text.Normalizer.Form.NFKC);
        }
    }

    private static void sample(String name, byte[] bytes) throws Exception {
        String out = System.getProperty("sample.out");
        if (out == null || out.isBlank()) return;
        Path p = Path.of(out, name);
        Files.createDirectories(p.getParent());
        Files.write(p, bytes);
    }

    @Test
    @DisplayName("未払: 予定日と曜日を刷る・脚注は落ちない（印の無い紙と同じく）")
    void unpaidMark() throws Exception {
        byte[] plain = pdf.buildPdf(slip().build(), company());
        byte[] marked = pdf.buildPdf(slip().payLaterDueDate(LocalDate.of(2026, 9, 28)).build(), company());
        sample("後日払い_未払.pdf", marked);
        sample("後日払い_印なし.pdf", plain);
        String t = text(marked);
        assertThat(t.replace(" ", "")).contains("未払").contains("お支払予定日9/28(月)");
        // 印紙代の注記は紙に刷らない（09-18 裁定）。脚注の 2 行目が残っていれば縦予算は崩れていない
        assertThat(t).contains("価格に疑問");
        assertThat(text(plain)).doesNotContain("未払");
    }

    @Test
    @DisplayName("払った後の補印は「支払済 M/D」")
    void paidMark() throws Exception {
        byte[] paid = pdf.buildPdf(slip().payLaterDueDate(LocalDate.of(2026, 9, 28))
                .payLaterPaidAt(LocalDateTime.of(2026, 9, 29, 14, 5)).build(), company());
        sample("後日払い_支払済.pdf", paid);
        String t = text(paid);
        assertThat(t.replace(" ", "")).contains("支払済9/29").doesNotContain("未払");
        assertThat(t).contains("価格に疑問");
    }
}
