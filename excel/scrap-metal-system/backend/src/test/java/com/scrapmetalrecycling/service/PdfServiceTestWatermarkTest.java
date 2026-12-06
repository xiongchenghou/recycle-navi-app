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
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 テストの回の伝票は紙に「テスト」の斜めの大きな透かしを刷る（大王 2026-09-27 01:4x 問答卡・草稿 H の A）。
 * 本物の伝票には一文字も足さない。
 */
@DisplayName("伝票 PDF: テストの伝票の透かし")
class PdfServiceTestWatermarkTest {

    private final PdfService pdf = new PdfService(null, null);

    private static String textOf(byte[] bytes) throws Exception {
        try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(bytes)))) {
            StringBuilder sb = new StringBuilder();
            for (int i = 1; i <= doc.getNumberOfPages(); i++) sb.append(PdfTextExtractor.getTextFromPage(doc.getPage(i)));
            return java.text.Normalizer.normalize(sb.toString(), java.text.Normalizer.Form.NFKC);
        }
    }

    private static SlipPrintDTO slip(Boolean test) {
        BigDecimal w = new BigDecimal("10.0");
        return SlipPrintDTO.builder()
                .slipNo(100041).slipType("PURCHASE")
                .transactionDate(LocalDateTime.of(2026, 9, 27, 1, 33))
                .customerName("架空 次郎").plateNo("4444").operatorName("架空 太郎")
                .items(List.of(SlipPrintDTO.SlipItemPrintDTO.builder()
                        .lineNo(1).productName("上銅").grossWeight(w).netWeight(w)
                        .unitPrice(new BigDecimal("1000")).amount(new BigDecimal("10000")).build()))
                .totalNetWeight(w).totalAmountBeforeTax(new BigDecimal("9091"))
                .taxRate(new BigDecimal("10.00")).taxAmount(new BigDecimal("909")).totalAmount(new BigDecimal("10000"))
                .isTest(test)
                .build();
    }

    private static CompanySettings settings() {
        return CompanySettings.builder().companyName("架空商事(株)").build();
    }

    private static int count(String text, String word) {
        int n = 0;
        for (int i = text.indexOf(word); i >= 0; i = text.indexOf(word, i + 1)) n++;
        return n;
    }

    @Test
    @DisplayName("🔴 テストの伝票は 3 区画（三連）すべてに「テスト」")
    void testSlipCarriesWatermarkOnEverySection() throws Exception {
        assertThat(count(textOf(pdf.buildPdf(slip(true), settings())), "テスト")).isEqualTo(3);
    }

    @Test
    @DisplayName("本物の伝票（印なし・古い控え）は何も足さない")
    void liveSlipIsUnchanged() throws Exception {
        assertThat(textOf(pdf.buildPdf(slip(false), settings()))).doesNotContain("テスト");
        assertThat(textOf(pdf.buildPdf(slip(null), settings()))).as("印を持たない古い控え").doesNotContain("テスト");
    }
}
